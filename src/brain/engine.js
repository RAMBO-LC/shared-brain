import { execFile } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, renameSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { compileContext, lintVault } from './context.js';
import { hashText } from './prompt.js';
import { createMarkdown, maxNoteBytes, parseNote, Vault, VaultError } from './vault.js';

export function inspectBrain(root) {
  const snapshot = new Vault(root).read();
  return {
    roles: snapshot.notes.filter(note => note.kind === 'role').map(({ id, title, path, status }) => ({ id, title, path, status })),
    issues: lintVault(snapshot),
  };
}

function runLingua(script, passages, rate) {
  const executable = process.env.SHARED_BRAIN_PYTHON || (process.platform === 'win32' ? 'python' : 'python3');
  return new Promise((resolveResult, reject) => {
    const child = execFile(executable, [script], { maxBuffer: 2 * 1024 * 1024, timeout: 180000 }, (error, stdout) => {
      if (error) {
        reject(new VaultError('LLMLingua-2 could not run. Check the Python environment and local model setup.'));
        return;
      }
      try {
        const parsed = JSON.parse(stdout);
        if (!Array.isArray(parsed) || parsed.length !== passages.length || parsed.some(item => typeof item !== 'string')) {
          throw new Error('Invalid model response');
        }
        resolveResult(parsed);
      } catch {
        reject(new VaultError('LLMLingua-2 returned an invalid response.'));
      }
    });
    child.stdin.on('error', () => {});
    child.stdin.end(JSON.stringify({ rate, passages }));
  });
}

export async function buildPacket(root, input, modelScript = resolve('scripts/compress_prose.py')) {
  const vault = new Vault(root);
  const { notes } = vault.read();
  const params = { ...input, vault: hashText(vault.root) };
  const first = compileContext(notes, params);
  let result = first;
  if (params.rate !== undefined && first.compressible.length) {
    const selected = first.compressible.slice(0, 32);
    const output = await runLingua(modelScript, selected.map(item => item.text), params.rate);
    const modelText = new Map(selected.map((item, index) => [item.digest, output[index]]));
    result = compileContext(notes, { ...params, modelText });
  }
  const { compressible: _, ...packet } = result;
  return packet;
}

export function addEntry(root, input) {
  if (typeof input.title !== 'string' || !input.title.trim() || input.title.length > 100) {
    throw new VaultError('Use a title of up to 100 characters.');
  }
  const title = input.title.trim();
  const id = title.normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  if (!id) throw new VaultError('Include a letter or number in the note title.');
  const vault = new Vault(root);
  if (input.kind === 'role') {
    const { roles } = inspectBrain(root);
    if (input.parent && !roles.some(role => role.id === input.parent)) throw new VaultError('Choose an existing parent role.');
    const fields = { title, kind: 'role', inherits: input.parent ? [input.parent] : [] };
    return vault.save({ id, raw: createMarkdown(fields, '## Responsibilities\n\nDescribe this role and add links to its key decisions.') });
  }
  if (input.kind !== 'handoff' || typeof input.summary !== 'string' || !input.summary.trim()) {
    throw new VaultError('Describe the handoff before saving.');
  }
  const fields = { title, kind: 'handoff', from: input.from, to: input.to, roles: [input.to] };
  return vault.save({ id, raw: createMarkdown(fields, '## Handoff\n\n' + input.summary.trim()) });
}

export function seedExample(root, template) {
  if (existsSync(root)) return root;
  const staging = mkdtempSync(join(dirname(root), '.brain-example-'));
  try {
    cpSync(template, staging, { recursive: true });
    try {
      renameSync(staging, root);
    } catch (error) {
      if (!existsSync(root)) throw error;
    }
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
  return root;
}

export function brainRelationships(contents) {
  const notes = new Map();
  for (const [path, raw] of contents) {
    const match = path.match(/^(roles|notes|sources)\/([a-z0-9]+(?:-[a-z0-9]+)*)\.md$/);
    if (!match || Buffer.byteLength(raw) > maxNoteBytes) continue;
    try {
      const note = parseNote(match[2], path, raw);
      if (note.status === 'active') notes.set(path, note);
    } catch {
      // Studio lint reports malformed notes.
    }
  }
  const edges = [];
  for (const note of notes.values()) {
    const relationships = [
      [note.from, 'Handoff sender'],
      [note.to, 'Handoff recipient'],
      ...note.inherits.map(id => [id, 'Parent role']),
      ...note.roles.map(id => [id, 'Role memory']),
    ];
    const seen = new Set();
    for (const [id, alias] of relationships) {
      const to = 'roles/' + id + '.md';
      if (notes.get(to)?.kind !== 'role' || to === note.path || seen.has(to)) continue;
      seen.add(to);
      edges.push({ from: note.path, target: id, to, alias, embed: false });
    }
  }
  return edges;
}
