import { createHash, randomUUID } from 'node:crypto';
import { linkSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import matter from 'gray-matter';
import { basename, join, resolve } from 'node:path';

export const kinds = ['role', 'decision', 'note', 'handoff', 'source'];
const folders = { role: 'roles', decision: 'notes', note: 'notes', handoff: 'notes', source: 'sources' };
const statusValues = ['active', 'draft', 'superseded'];
const slug = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const maxNoteBytes = 256 * 1024;

export class VaultError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

export function parseNote(id, path, raw) {
  let fields, body;
  try {
    // Specify YAML so vault content cannot select another frontmatter engine.
    const frontmatter = raw.match(/^---[ \t]*\r?\n([\s\S]*?)^---[ \t]*(?:\r?\n|$)/m);
    if (frontmatter?.index === 0) {
      const parsed = matter('---\n' + frontmatter[1] + '---\n', { language: 'yaml' });
      fields = parsed.data;
      body = raw.slice(frontmatter[0].length);
    } else {
      fields = {};
      body = raw;
    }
  } catch {
    throw new VaultError('Invalid YAML frontmatter.');
  }
  const note = {
    id, path, raw, body,
    revision: createHash('sha256').update(raw).digest('hex'),
    title: fields.title ?? body.match(/^# (.+)$/m)?.[1]?.trim() ?? id,
    kind: fields.kind ?? 'note',
    status: fields.status ?? 'active',
    roles: fields.roles ?? [],
    inherits: fields.inherits ?? [],
    supersedes: fields.supersedes ?? [],
    expires: fields.expires instanceof Date && Number.isFinite(fields.expires.getTime())
      ? fields.expires.toISOString().slice(0, 10) : fields.expires ?? '',
    compress: fields.compress === true,
    from: fields.from ?? '',
    to: fields.to ?? '',
  };
  if (!kinds.includes(note.kind) || !statusValues.includes(note.status) ||
      typeof note.title !== 'string' || !note.title.trim() || note.title.length > 150 || /[\r\n]/.test(note.title)) {
    throw new VaultError('Use a valid title, kind, and status.');
  }
  for (const list of [note.roles, note.inherits, note.supersedes]) {
    if (!Array.isArray(list) || list.some(value => typeof value !== 'string' || !slug.test(value))) {
      throw new VaultError('Role and note references must be lists of IDs.');
    }
  }
  const correctExpiry = !note.expires || (typeof note.expires === 'string' &&
    /^\d{4}-\d{2}-\d{2}$/.test(note.expires) &&
    Number.isFinite(Date.parse(note.expires)) &&
    new Date(note.expires).toISOString().startsWith(note.expires));
  if (!correctExpiry) throw new VaultError('Use YYYY-MM-DD for expires.');
  if ([note.from, note.to].some(value => value && (typeof value !== 'string' || !slug.test(value))) ||
      (note.kind === 'handoff' && (!note.from || !note.to || note.from === note.to))) {
    throw new VaultError('A handoff needs distinct from and to role IDs.');
  }
  note.links = [...new Set([...body.replace(/^( {0,3})(`{3,}|~{3,})[^\n]*\n[\s\S]*?^ {0,3}(?:`{3,}|~{3,})[^\n]*$/gm, '').matchAll(/\[\[(?:(?:roles|notes|sources)\/)?([a-z0-9-]+)(?:\.md)?(?:#[^\]|]+)?(?:\|[^\]]+)?\]\]/g)].map(link => link[1]))];
  return note;
}

export class Vault {
  constructor(root) {
    this.root = realpathSync(resolve(root));
  }

  folder(name, create = false) {
    const directory = join(this.root, name);
    if (create) mkdirSync(directory, { recursive: true });
    try {
      if (!lstatSync(directory).isDirectory()) throw new VaultError(name + ' must be a vault directory.');
    } catch (error) {
      if (error.code === 'ENOENT') return null;
      throw error;
    }
    return directory;
  }

  read() {
    const notes = [];
    const issues = [];
    for (const name of ['roles', 'notes', 'sources']) {
      const directory = this.folder(name);
      if (!directory) continue;
      for (const entry of readdirSync(directory, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name, 'en'))) {
        if (!entry.isFile() || !entry.name.endsWith('.md')) continue;
        const id = basename(entry.name, '.md');
        const path = name + '/' + entry.name;
        try {
          const file = join(directory, entry.name);
          const stats = lstatSync(file);
          if (!slug.test(id) || id.length > 100 || !stats.isFile() || stats.size > maxNoteBytes) throw new VaultError('Invalid ID or file size.');
          const note = parseNote(id, path, readFileSync(file, 'utf8'));
          if (folders[note.kind] !== name) throw new VaultError('Move this file to ' + folders[note.kind] + '/.');
          notes.push(note);
        } catch (error) {
          issues.push({ id, message: path + ' — ' + error.message });
        }
      }
    }
    const counts = new Map();
    for (const note of notes) counts.set(note.id, (counts.get(note.id) ?? 0) + 1);
    for (const [id, count] of counts) {
      if (count > 1) issues.push({ id, message: 'Duplicate note ID: ' + id });
    }
    return { notes: notes.filter(note => counts.get(note.id) === 1), issues };
  }

  save({ id, raw, revision }) {
    if (typeof id !== 'string' || id.length > 100 || !slug.test(id)) throw new VaultError('Use a lowercase kebab-case ID.');
    if (typeof raw !== 'string' || !raw.trim() || Buffer.byteLength(raw) > maxNoteBytes) {
      throw new VaultError('Markdown must contain between 1 and 262144 bytes.');
    }
    const { notes, issues } = this.read();
    const current = notes.find(note => note.id === id);
    if (issues.some(issue => issue.id === id)) throw new VaultError('Resolve the vault issue for this ID before saving.', 409);
    if ((current?.revision ?? null) !== (revision ?? null)) throw new VaultError('This note changed on disk. Reload it before saving.', 409);
    if (current?.kind === 'source') throw new VaultError('Imported sources are preserved. Create a linked note to add synthesis.', 409);
    const parsed = parseNote(id, '', raw);
    if (current && current.kind !== parsed.kind) throw new VaultError('The kind of an existing note is fixed.');
    if (parsed.kind === 'handoff' &&
        [parsed.from, parsed.to].some(role => !notes.some(note => note.id === role && note.kind === 'role'))) {
      throw new VaultError('Choose roles that exist in this vault.');
    }
    const directory = this.folder(folders[parsed.kind], true);
    const target = join(directory, id + '.md');
    const temp = join(directory, '.' + randomUUID() + '.tmp');
    try {
      writeFileSync(temp, raw, { flag: 'wx' });
      // Catch external edits made while preparing the replacement.
      let actual = null;
      try {
        if (!lstatSync(target).isFile()) throw new VaultError('Note path is occupied.', 409);
        actual = createHash('sha256').update(readFileSync(target)).digest('hex');
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
      }
      if (actual !== (revision ?? null)) throw new VaultError('This note changed on disk. Reload it before saving.', 409);
      if (current) {
        renameSync(temp, target);
      } else {
        try {
          linkSync(temp, target);
        } catch (error) {
          if (error.code === 'EEXIST') throw new VaultError('A note with this ID was just created.', 409);
          throw error;
        }
      }
    } finally {
      try { unlinkSync(temp); } catch (error) { if (error.code !== 'ENOENT') throw error; }
    }
    return { ...parsed, path: folders[parsed.kind] + '/' + id + '.md' };
  }
}

export function createMarkdown(fields, body) {
  return '---\n' + Object.entries(fields).map(([key, value]) => key + ': ' + JSON.stringify(value)).join('\n') + '\n---\n\n' + body + '\n';
}
