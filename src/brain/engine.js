import { execFile } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, renameSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { compileContext, lintVault } from './context.js';
import { hashText } from './prompt.js';
import { createMarkdown, maxNoteBytes, parseSnapshot, teamPath, Vault, VaultError } from './vault.js';

export function inspectBrain(root) {
  const snapshot = new Vault(root).read();
  return {
    roles: snapshot.notes.filter(note => note.kind === 'role').map(({ id, title, path, status }) => ({ id, title, path, status })),
    teamPath: snapshot.notes.find(note => note.kind === 'team')?.path ?? null,
    issues: lintVault(snapshot),
  };
}

function runPython(script, input, model) {
  const executable = process.env.SHARED_BRAIN_PYTHON || (process.platform === 'win32' ? 'python' : 'python3');
  return new Promise((resolveResult, reject) => {
    const child = execFile(executable, [script], { maxBuffer: 2 * 1024 * 1024, timeout: 180000 }, (error, stdout) => {
      if (error) {
        reject(new VaultError(model + ' could not run. Check the Python environment and local model setup.'));
        return;
      }
      try {
        resolveResult(JSON.parse(stdout));
      } catch {
        reject(new VaultError(model + ' returned an invalid response.'));
      }
    });
    child.stdin.on('error', () => {});
    child.stdin.end(JSON.stringify(input));
  });
}

export async function explainPacket(input, script) {
  const {
    included, reused, trimmedBytes, modelSaved, packetBytes, sources,
    temperature = 0, topP = 0.9, maxOutputTokens = 100,
  } = input;
  if (!Number.isFinite(temperature) || temperature < 0 || temperature > 1.5 ||
      !Number.isFinite(topP) || topP < 0.1 || topP > 1 ||
      !Number.isInteger(maxOutputTokens) || maxOutputTokens < 32 || maxOutputTokens > 256) {
    throw new VaultError('Choose valid temperature, top-p and output token settings.');
  }
  const measures = [included, reused, trimmedBytes, modelSaved, packetBytes];
  if (measures.some(value => !Number.isSafeInteger(value) || value < 0 || value > 1000000) ||
      !Array.isArray(sources) || sources.length > 8 || sources.some(item => typeof item !== 'string' || item.length > 200)) {
    throw new VaultError('Expected measured packet data and up to eight source labels.');
  }
  const summary = await runPython(script, {
    newPassages: included, reusedPassages: reused, exactPromptBytesRemoved: trimmedBytes,
    linguaBytesRemovedFromPassages: modelSaved, preparedPacketBytes: packetBytes, sources,
    temperature, topP, maxOutputTokens,
  }, 'Qwen');
  if (typeof summary !== 'string' || !summary.trim() || summary.length > 3000) {
    throw new VaultError('Qwen returned an empty or invalid explanation.');
  }
  return { model: 'Qwen2.5-0.5B-Instruct', summary };
}

export async function buildPacket(root, input, modelScript = resolve('scripts/compress_prose.py')) {
  const vault = new Vault(root);
  const { notes } = vault.read();
  const params = { ...input, vault: hashText(vault.root) };
  const first = compileContext(notes, params);
  let result = first;
  if (params.rate !== undefined && first.compressible.length) {
    const selected = first.compressible.slice(0, 32);
    const passages = selected.map(item => item.text);
    const output = await runPython(modelScript, { rate: params.rate, passages }, 'LLMLingua-2');
    if (!Array.isArray(output) || output.length !== passages.length || output.some(item => typeof item !== 'string')) {
      throw new VaultError('LLMLingua-2 returned an invalid response.');
    }
    const modelText = new Map(selected.map((item, index) => [item.digest, output[index]]));
    result = compileContext(notes, { ...params, modelText });
  }
  const { compressible: _, ...packet } = result;
  return packet;
}

const starterTeam = '# Team roles\n\n## Shared working context\n\n<!-- Add team conventions here. Use headings like ## Role: reviewer for guidance specific to a role. -->\n';

export function addEntry(root, input) {
  const vault = new Vault(root);
  if (input.kind === 'team') return vault.ensureTeamMap(starterTeam);
  if (typeof input.title !== 'string' || !input.title.trim() || input.title.length > 100) {
    throw new VaultError('Use a title of up to 100 characters.');
  }
  const title = input.title.trim();
  const id = title.normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  if (!id) throw new VaultError('Include a letter or number in the note title.');
  if (input.kind === 'role') {
    const { roles } = inspectBrain(root);
    if (input.parent && !roles.some(role => role.id === input.parent)) throw new VaultError('Choose an existing parent role.');
    const fields = { title, kind: 'role', inherits: input.parent ? [input.parent] : [] };
    vault.ensureTeamMap(starterTeam);
    const profile = createMarkdown(fields, '# ' + title + '\n\n<!-- Describe the purpose of this role and link to required context. -->');
    return vault.createRole(id, profile, {
      'responsibilities.md': '# Responsibilities\n\n<!-- Record the work owned by this role. -->\n',
      'project-context.md': '# Project context\n\n<!-- Record current projects, decisions, and dependencies. -->\n',
      'shared-knowledge.md': createMarkdown({ share: 'team' }, '# Shared knowledge\n\n<!-- Add knowledge this role wants other roles to find when relevant. -->'),
    });
  }
  if (input.kind !== 'handoff' || typeof input.summary !== 'string' || !input.summary.trim()) {
    throw new VaultError('Describe the handoff before saving.');
  }
  const fields = { title, kind: 'handoff', from: input.from, to: input.to, roles: [input.to] };
  return vault.save({ id, raw: createMarkdown(fields, '## Handoff\n\n' + input.summary.trim()) });
}

export function seedExample(root, template) {
  if (existsSync(root)) return root;
  mkdirSync(dirname(root), { recursive: true });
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
  const { notes } = parseSnapshot(Array.from(contents, ([path, raw]) => [path, () => {
    if (Buffer.byteLength(raw) > maxNoteBytes) throw new VaultError('Note exceeds the size limit.');
    return raw;
  }]));
  const profiles = new Map(notes.filter(note => note.kind === 'role' && note.status === 'active')
    .map(note => [note.id, note.path]));
  const edges = [];
  for (const note of notes) {
    if (note.status !== 'active') continue;
    const relationships = [
      [note.from, 'Handoff sender'],
      [note.to, 'Handoff recipient'],
      [note.owner, 'Role folder'],
      ...note.inherits.map(id => [id, 'Parent role']),
      ...note.roles.map(id => [id, 'Role memory']),
    ];
    if (note.path === teamPath) {
      for (const id of profiles.keys()) relationships.push([id, 'Team role map']);
    }
    const seen = new Set();
    for (const [id, alias] of relationships) {
      const to = profiles.get(id);
      if (!to || to === note.path || seen.has(to)) continue;
      seen.add(to);
      const member = note.kind !== 'role' && note.kind !== 'team';
      edges.push({ from: note.path, target: id, to, alias, embed: false, ...(member ? { roleId: id } : {}) });
    }
  }
  return edges;
}
