import { createHash, randomUUID } from 'node:crypto';
import { linkSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { readFrontmatter } from '../shared/read-frontmatter.mjs';
import { dirname, join, posix, resolve } from 'node:path';

export const kinds = ['team', 'role', 'decision', 'note', 'handoff', 'source'];
export const teamPath = 'role.md';
const folders = { role: 'roles', decision: 'notes', note: 'notes', handoff: 'notes', source: 'sources' };
const statusValues = ['active', 'draft', 'superseded'];
export const roleId = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const usableSegment = segment => segment && !segment.startsWith('.') && !/[\u0000-\u001f\\]/.test(segment) && segment.length <= 240;
export const validMemoryId = id => typeof id === 'string' && id.length <= 4096 &&
  (id === teamPath || roleId.test(id) && id.length <= 100 ||
    id.startsWith('roles/') && id.split('/').length >= 3 && id.split('/').every(usableSegment));

function location(path) {
  if (path === teamPath) return { id: teamPath, defaultKind: 'team' };
  const parts = path.split('/');
  const [area, first] = parts;
  if (!path.endsWith('.md') || !parts.every(usableSegment)) return null;
  if (parts.length === 2 && ['roles', 'notes', 'sources'].includes(area)) {
    const id = first.slice(0, -3);
    if (!roleId.test(id) || id.length > 100) throw new VaultError('Use a lowercase kebab-case filename.');
    return { id, defaultKind: area === 'roles' ? 'role' : area === 'sources' ? 'source' : 'note' };
  }
  if (area !== 'roles' || parts.length < 3) return null;
  if (!roleId.test(first) || first.length > 100) throw new VaultError('Use a lowercase kebab-case role folder name.');
  if (parts.length === 3 && parts[2] === first + '.md') return { id: first, defaultKind: 'role' };
  return { id: path.slice(0, -3), defaultKind: 'note', owner: first };
}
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
    ({ data: fields, body } = readFrontmatter(raw));
  } catch {
    throw new VaultError('Invalid YAML frontmatter.');
  }
  const place = location(path);
  const note = {
    id, path, raw, body,
    revision: createHash('sha256').update(raw).digest('hex'),
    title: fields.title ?? body.match(/^# (.+)$/m)?.[1]?.trim() ?? id,
    kind: fields.kind ?? place?.defaultKind ?? 'note',
    owner: place?.owner,
    share: fields.share ?? 'role',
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
      !['role', 'team'].includes(note.share) || typeof note.title !== 'string' || !note.title.trim() || note.title.length > 150 || /[\r\n]/.test(note.title)) {
    throw new VaultError('Use a valid title, kind, and status.');
  }
  for (const list of [note.roles, note.inherits]) {
    if (!Array.isArray(list) || list.some(value => typeof value !== 'string' || !roleId.test(value))) {
      throw new VaultError('Role and note references must be lists of IDs.');
    }
  }
  if (!Array.isArray(note.supersedes) || note.supersedes.some(value => !validMemoryId(value))) {
    throw new VaultError('Supersedes must be a list of note IDs.');
  }
  const correctExpiry = !note.expires || (typeof note.expires === 'string' &&
    /^\d{4}-\d{2}-\d{2}$/.test(note.expires) &&
    Number.isFinite(Date.parse(note.expires)) &&
    new Date(note.expires).toISOString().startsWith(note.expires));
  if (!correctExpiry) throw new VaultError('Use YYYY-MM-DD for expires.');
  if ([note.from, note.to].some(value => value && (typeof value !== 'string' || !roleId.test(value))) ||
      (note.kind === 'handoff' && (!note.from || !note.to || note.from === note.to))) {
    throw new VaultError('A handoff needs distinct from and to role IDs.');
  }
  note.links = linkTargets(body);
  return note;
}

export function linkTargets(body) {
  const prose = body.replace(/^( {0,3})(`{3,}|~{3,})[^\n]*\n[\s\S]*?^ {0,3}(?:`{3,}|~{3,})[^\n]*$/gm, '');
  return [...new Set([...prose.matchAll(/\[\[([^#|\]\r\n]+)(?:#[^\]|]+)?(?:\|[^\]]+)?\]\]/g)].map(link => link[1].trim()).filter(Boolean))];
}

export function createLinkResolver(notes) {
  const paths = new Map(notes.map(note => [note.path, note.id]));
  const ids = new Set(notes.map(note => note.id));
  const basenames = new Map();
  for (const note of notes) {
    const basename = posix.basename(note.path, '.md');
    basenames.set(basename, basenames.has(basename) ? null : note.id);
  }
  return (from, target) => {
    const name = target.replace(/\.md$/, '');
    const file = name + '.md';
    const relative = paths.get(posix.join(posix.dirname(from), file));
    if (target.startsWith('./') || target.startsWith('../')) return relative;
    const oldProfile = /^roles\/([^/]+)$/.exec(name)?.[1];
    return paths.get(file) ?? relative ?? (ids.has(name) ? name : undefined) ??
      (oldProfile && ids.has(oldProfile) ? oldProfile : basenames.get(name));
  };
}

export function parseSnapshot(entries) {
  const index = new Map();
  const duplicates = new Set();
  const issues = [];
  for (const [path, load] of entries) {
    let id = path;
    try {
      const place = location(path);
      if (!place) continue;
      id = place.id;
      const raw = load();
      const note = parseNote(id, path, raw);
      const allowed = place.defaultKind === 'note'
        ? ['note', 'decision', 'handoff', ...(place.owner ? ['source'] : [])]
        : [place.defaultKind];
      if (!allowed.includes(note.kind)) {
        throw new VaultError('This file needs kind ' + allowed.join(', ') + '.');
      }
      const existing = index.get(id);
      if (existing) {
        if (note.kind === 'role' && existing.kind === 'role' && !!note.path.startsWith('roles/' + id + '/') !== !!existing.path.startsWith('roles/' + id + '/')) {
          const canonical = note.path.startsWith('roles/' + id + '/') ? note : existing;
          index.set(id, canonical);
          issues.push({ id, message: 'Both role profiles exist. Using ' + canonical.path + '.' });
        } else {
          duplicates.add(id);
          issues.push({ id, message: 'Duplicate note ID: ' + id });
        }
      } else {
        index.set(id, note);
      }
    } catch (error) {
      issues.push({ id, message: path + ' — ' + error.message });
    }
  }
  return { notes: [...index.values()].filter(note => !duplicates.has(note.id)), issues };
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
    const entries = [];
    const add = path => entries.push([path, () => {
      const file = join(this.root, path);
      const stats = lstatSync(file);
      if (!stats.isFile() || stats.size > maxNoteBytes) throw new VaultError('Expected a Markdown file up to 256 KiB.');
      return readFileSync(file, 'utf8');
    }]);
    if (readdirSync(this.root).includes(teamPath)) add(teamPath);

    const walk = (directory, relative, depth) => {
      if (depth > 40) return;
      for (const entry of readdirSync(directory, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name, 'en'))) {
        if (!usableSegment(entry.name)) continue;
        const child = relative + '/' + entry.name;
        if (entry.isDirectory() && relative.startsWith('roles')) walk(join(directory, entry.name), child, depth + 1);
        if (entry.isFile() && entry.name.endsWith('.md')) add(child);
      }
    };

    for (const name of ['roles', 'notes', 'sources']) {
      const directory = this.folder(name);
      if (directory) walk(directory, name, 0);
    }
    return parseSnapshot(entries);
  }

  createRole(id, profile, companions) {
    const { notes, issues } = this.read();
    if (!roleId.test(id) || id.length > 100) throw new VaultError('Use a lowercase kebab-case ID.');
    if (notes.some(note => note.id === id) || issues.some(issue => issue.id === id)) {
      throw new VaultError('A vault note already uses this role ID.', 409);
    }
    const directory = this.folder('roles', true);
    const target = join(directory, id);
    const files = { ...companions, [id + '.md']: profile };
    const staging = mkdtempSync(join(directory, '.role-'));
    try {
      for (const [name, text] of Object.entries(files)) writeFileSync(join(staging, name), text);
      // Reserve an absent directory so concurrent role creation cannot replace an existing brain.
      mkdirSync(target);
      try {
        renameSync(staging, target);
      } catch (error) {
        // Some platforms cannot replace an empty directory with rename.
        if (!['EPERM', 'EEXIST', 'ENOTEMPTY'].includes(error.code)) throw error;
        for (const [name] of Object.entries(files)) linkSync(join(staging, name), join(target, name));
      }
    } catch (error) {
      if (error.code === 'EEXIST') throw new VaultError('This role folder already exists.', 409);
      throw error;
    } finally {
      rmSync(staging, { recursive: true, force: true });
    }
    return { path: 'roles/' + id + '/' + id + '.md' };
  }

  ensureTeamMap(raw) {
    const file = join(this.root, teamPath);
    try {
      writeFileSync(file, raw, { flag: 'wx' });
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      if (!lstatSync(file).isFile()) throw new VaultError('role.md must be a regular Markdown file.');
    }
    return { path: teamPath };
  }

  save({ id, raw, revision }) {
    if (typeof id !== 'string' || id.length > 100 || !roleId.test(id)) throw new VaultError('Use a lowercase kebab-case ID.');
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
    const fallbackFolder = folders[parsed.kind];
    if (!fallbackFolder) throw new VaultError('Use the role folder workflow to create this entry.');
    const path = current?.path ?? fallbackFolder + '/' + id + '.md';
    const directory = this.folder(dirname(path), true);
    const target = join(this.root, path);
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
    return { ...parsed, path };
  }
}

export function createMarkdown(fields, body) {
  return '---\n' + Object.entries(fields).map(([key, value]) => key + ': ' + JSON.stringify(value)).join('\n') + '\n---\n\n' + body + '\n';
}
