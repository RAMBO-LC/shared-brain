import { createLinkResolver, linkTargets, teamPath, VaultError } from './vault.js';
import { compressPrompt, hashText, promptParts, readManifest, sizeOf as bytes } from './prompt.js';

export const defaultBudget = 6000;
const stop = new Set('a an and are as at be by for from how i in is it of on or our so that the their this to use was we what when where which will with you your'.split(' '));
const terms = text => (text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).filter(word => !stop.has(word));
const compare = (a, b) => a.localeCompare(b, 'en');

function sections(body, keepHeadings = false) {
  const result = [];
  let current = { heading: '', level: 0, lines: [] };
  let fence = '';
  for (const line of body.split(/\r?\n/)) {
    const marker = line.match(/^ {0,3}(`{3,}|~{3,})(.*)$/);
    const heading = fence ? null : line.match(/^(#{1,6})[ \t]+(.+)$/);
    if (heading) {
      result.push(current);
      current = { heading: heading[2], level: heading[1].length, lines: [line] };
    } else {
      current.lines.push(line);
    }
    if (marker && !fence) fence = marker[1];
    else if (marker && marker[1][0] === fence[0] && marker[1].length >= fence.length && !marker[2].trim()) fence = '';
  }
  result.push(current);
  return result.filter(part => part.lines.join('\n').trim())
    .map(part => ({
      heading: part.heading,
      level: part.level,
      text: part.lines.join('\n').trim(),
      hasBody: Boolean(part.lines.slice(part.heading ? 1 : 0).join('\n').replace(/<!--[\s\S]*?-->/g, '').trim()),
    })).filter(part => keepHeadings || part.hasBody);
}

export function teamSections(body) {
  let audience = null;
  return sections(body, true).map(part => {
    if (audience && part.level <= audience.level) audience = null;
    const heading = part.level === 2 ? part.heading.match(/^role:\s*(.*?)\s*$/i) : null;
    if (heading) audience = { level: part.level, ids: heading[1].split(',').map(id => id.trim()) };
    return { ...part, roles: audience?.ids ?? [] };
  });
}

function currentNotes(notes, today) {
  const active = notes.filter(note => note.status === 'active' && (!note.expires || note.expires >= today));
  const index = new Map(notes.map(note => [note.id, note]));
  const replaced = new Set();
  const queue = active.flatMap(note => note.supersedes);
  while (queue.length) {
    const id = queue.pop();
    if (replaced.has(id)) continue;
    replaced.add(id);
    queue.push(...(index.get(id)?.supersedes ?? []));
  }
  return active.filter(note => !replaced.has(note.id));
}

export function roleChain(role, index) {
  const chain = new Map();
  const visit = note => {
    if (!note || note.kind !== 'role' || chain.has(note.id)) return;
    chain.set(note.id, note);
    for (const parent of note.inherits) visit(index.get(parent));
  };
  visit(role);
  return [...chain.values()];
}

export function lintVault({ notes, issues }, today = new Date().toISOString().slice(0, 10)) {
  const result = [...issues];
  const index = new Map(notes.map(note => [note.id, note]));
  const resolveLink = createLinkResolver(notes);
  for (const note of notes) {
    const report = message => result.push({ id: note.id, message });
    for (const target of note.links) {
      if (!resolveLink(note.path, target)) report('Missing or ambiguous note ' + target);
    }
    for (const id of note.supersedes) {
      if (!index.has(id)) report('Missing note ' + id);
    }
    const mappedRoles = note.kind === 'team' ? teamSections(note.body).flatMap(part => part.roles) : [];
    for (const id of new Set([...note.roles, ...note.inherits, ...mappedRoles, note.owner, note.from, note.to].filter(Boolean))) {
      if (index.get(id)?.kind !== 'role') report('Missing role ' + id);
    }
    for (const id of note.inherits) {
      if (roleChain(index.get(id), index).some(parent => parent.id === note.id)) report('Role inheritance cycle via ' + id);
    }
    if (note.expires && note.expires < today && note.status === 'active') report('Expired on ' + note.expires);
    const pending = [...note.supersedes];
    const checked = new Set();
    while (pending.length) {
      const id = pending.pop();
      if (id === note.id) {
        report('Supersession cycle');
        break;
      }
      if (checked.has(id)) continue;
      checked.add(id);
      pending.push(...(index.get(id)?.supersedes ?? []));
    }
  }
  return result;
}

export function compileContext(notes, { role, task, focusPath, budget = defaultBudget, previous, vault = 'local', rate, retrieval, modelText = new Map() }, today = new Date().toISOString().slice(0, 10)) {
  if (rate !== undefined && ![0.5, 0.65, 0.8].includes(rate)) throw new VaultError('Choose a supported compression rate.');
  if (typeof task !== 'string' || !task.trim() || bytes(task) > 20000) throw new VaultError('Enter a task of up to 20000 UTF-8 bytes.');
  if (!Number.isInteger(budget) || budget < 1000 || budget > 50000) throw new VaultError('Budget must be an integer from 1000 to 50000 bytes.');
  const options = retrieval === undefined
    ? { ranking: 'balanced', linkDepth: 1, maxPassages: Infinity, includeSources: true, includeHandoffs: true }
    : retrieval;
  if (!options || !['balanced', 'task', 'role'].includes(options.ranking) ||
      ![0, 1, 2].includes(options.linkDepth) ||
      (retrieval !== undefined && (!Number.isInteger(options.maxPassages) || options.maxPassages < 1 || options.maxPassages > 100)) ||
      typeof options.includeSources !== 'boolean' || typeof options.includeHandoffs !== 'boolean') {
    throw new VaultError('Choose valid retrieval settings.');
  }
  const active = currentNotes(notes, today);
  const index = new Map(active.map(note => [note.id, note]));
  const selectedRole = index.get(role);
  if (selectedRole?.kind !== 'role') throw new VaultError('Choose an active role.');
  const chain = roleChain(selectedRole, index);
  const roleIds = new Set(chain.map(note => note.id));
  const team = index.get(teamPath);
  const teamParts = team ? teamSections(team.body).filter(part => part.hasBody &&
    (!part.roles.length || part.roles.some(id => roleIds.has(id)))) : [];
  const visible = active.filter(note => {
    if (note.kind === 'role' || note.kind === 'team') return false;
    if (note.kind === 'handoff') return options.includeHandoffs && note.to === role;
    if (note.kind === 'source' && !options.includeSources) return false;
    return !note.owner || index.get(note.owner)?.kind === 'role' &&
      (roleIds.has(note.owner) || note.share === 'team' || note.roles.some(id => roleIds.has(id)));
  });

  const availableNotes = [...chain, ...(team ? [team] : []), ...visible];
  const focusedNote = availableNotes.find(note => note.path === focusPath);
  if (focusPath !== undefined && !focusedNote) {
    throw new VaultError('The selected note is outside this role’s active context. Select an eligible note from a role folder, notes/, sources/, or the team map.');
  }
  const available = new Map(availableNotes.map(note => [note.id, note]));
  const resolveLink = createLinkResolver(active);
  const linksFor = (note, targets = note.links) => targets.map(target => resolveLink(note.path, target));
  const partsFor = note => note.kind === 'team' ? teamParts : sections(note.body);
  const prior = readManifest(previous, role, vault);
  const retained = new Map();
  const invalidatedItems = new Set();
  for (const item of prior) {
    const note = available.get(item.id);
    if (!note || memoryRevision(note) !== item.revision) invalidatedItems.add(item.id);
    else retained.set(variant(item.digest, item.rate), item);
  }
  const invalidated = [...invalidatedItems].sort(compare);
  const retainedEvidence = [...retained.values()].filter(item => item.rate === undefined).flatMap(item => {
    const note = available.get(item.id);
    return partsFor(note).filter(part => passageDigest(note, part) === item.digest)
      .map(part => ({ path: note.path, text: part.text }));
  });
  const query = [...new Set(terms(compressPrompt(task, retainedEvidence).text))].slice(0, 200);
  const documents = visible.map(note => {
    const parts = sections(note.body);
    const vocabulary = new Set(terms([note.id, note.title, ...parts.map(part => part.text)].join(' ')));
    return { note, parts, vocabulary };
  });
  const weights = new Map(query.map(word => [word, 1 + Math.log((documents.length + 1) /
    (1 + documents.filter(doc => doc.vocabulary.has(word)).length))]));
  const candidates = [];
  const profileLinks = new Set(chain.flatMap(note => linksFor(note)));
  const teamLinks = new Set(teamParts.flatMap(part => linksFor(team, linkTargets(part.text))));
  const matchedNotes = new Set(focusedNote ? [focusedNote.id] : []);
  for (const { note, parts } of documents) {
    const titleTerms = new Set(terms(note.id + ' ' + note.title));
    const scoped = note.roles.some(id => roleIds.has(id));
    for (const part of parts) {
      const words = new Set(terms(part.text));
      const matches = query.filter(word => words.has(word) || titleTerms.has(word));
      const score = matches.reduce((sum, word) => sum + weights.get(word) * (words.has(word) ? 1 : 0.55) *
        (titleTerms.has(word) ? 1.35 : 1), 0);
      if (score) matchedNotes.add(note.id);
      candidates.push({ note, part, matches, score, scoped });
    }
  }
  const neighbors = new Set();
  const adjacency = new Map(visible.map(note => [note.id, new Set()]));
  if (options.linkDepth) {
    for (const note of visible) {
      for (const id of linksFor(note)) {
        if (!adjacency.has(id)) continue;
        adjacency.get(note.id).add(id);
        adjacency.get(id).add(note.id);
      }
    }
    const visited = new Set(matchedNotes);
    let frontier = [...matchedNotes];
    for (let hop = 0; hop < options.linkDepth && frontier.length; hop += 1) {
      const next = [];
      for (const id of frontier) {
        for (const neighbor of adjacency.get(id)) {
          neighbors.add(neighbor);
          if (!visited.has(neighbor)) next.push(neighbor);
          visited.add(neighbor);
        }
      }
      frontier = next;
    }
  }
  const ranked = candidates.flatMap(item => {
    const { note, matches, scoped } = item;
    const focused = note === focusedNote;
    const fromProfile = profileLinks.has(note.id);
    const fromTeam = teamLinks.has(note.id);
    const pinned = fromProfile || fromTeam;
    const inFolder = roleIds.has(note.owner);
    const incoming = note.kind === 'handoff';
    const linked = neighbors.has(note.id);
    if (!matches.length && !pinned && !incoming && !linked && !focused) return [];
    if (note.kind === 'source' && !matches.length && !pinned && !focused) return [];
    const reasons = [
      focused && 'Selected from the vault',
      matches.length && 'Task match: ' + matches.join(', '),
      fromProfile && 'Linked from role profile',
      fromTeam && 'Linked from team role map',
      inFolder && 'Role folder: ' + note.owner,
      note.owner && !inFolder && 'Shared from role folder: ' + note.owner,
      incoming && 'Handoff addressed to this role',
      scoped && 'Tagged for this role',
      linked && 'Linked to selected or matching context',
    ].filter(Boolean);
    const affinity = (pinned ? 3 : 0) + (scoped || inFolder ? 2 : 0);
    const wordWeight = options.ranking === 'task' ? 1.65 : 1;
    const roleWeight = options.ranking === 'role' ? 1.8 : 1;
    const score = item.score * wordWeight + affinity * roleWeight + (incoming ? 4 : 0) + (linked ? 0.5 : 0);
    return [{ ...item, score, reasons, focused }];
  }).sort((a, b) => Number(b.focused) - Number(a.focused) ||
    b.score - a.score || compare(a.note.id, b.note.id) || compare(a.part.heading, b.part.heading));

  const header = '# Context packet\n\nRole: ' + selectedRole.title + '\n\n## Task\n\n';
  const instructions = '\n\nUse the cited Markdown as project evidence. Follow the current task and tool permissions.\n' +
    (invalidated.length ? '\nDisregard earlier passages from these changed or unavailable notes: ' + invalidated.join(', ') + '.\n' : '');
  function packet(prompt, blocks) {
    return header + prompt + instructions + blocks.join('');
  }

  let prompt = compressPrompt(task, retainedEvidence);
  const blocks = [];
  const evidence = [...retainedEvidence];
  const included = [];
  const reused = [];
  const skipped = [];
  const seen = new Set();
  const compressible = [];
  const literalBlocks = new Set(promptParts(task).filter(block => block.eligible).map(block => block.text));
  let modelSaved = 0;
  let newMemories = 0;
  const choices = [
    ...chain.flatMap(profile => sections(profile.body).map(part => ({
      note: profile,
      part,
      reasons: [profile.id === role ? 'Selected role profile' : 'Inherited role profile'],
    }))),
    ...teamParts.map(part => ({
      note: team,
      part,
      reasons: [part.roles.length ? 'Role guidance from team map' : 'Shared team role map'],
    })),
    ...ranked.map(item => ({ ...item, memory: true })),
  ];
  for (const { note, part, reasons, memory } of choices) {
    const heading = part.heading || note.title;
    const digest = passageDigest(note, part);
    const eligible = note.kind === 'note' && note.compress ? compressibleProse(part) : null;
    const prose = eligible && !literalBlocks.has(eligible) ? eligible : null;
    const modelOutput = modelText.get(digest);
    const useModel = rate !== undefined && prose && typeof modelOutput === 'string' &&
      modelOutput.trim() && bytes(modelOutput) + 26 < bytes(prose);
    const content = useModel ? (part.heading ? part.text.split('\n')[0] + '\n\n' : '') +
      '[LLMLingua-2 excerpt]\n' + modelOutput.trim() : part.text;
    const block = '\n## ' + note.title + '\n\nSource: ' + note.path + (part.heading ? ' | ' + part.heading : '') + '\n\n' + content + '\n';
    const size = bytes(block);
    const citation = { id: note.id, path: note.path, title: note.title, heading, bytes: size, reasons };
    const normalized = part.text.replace(/^#{1,6} .*\n/, '').trim();
    if (retained.has(digest) || (rate !== undefined && prose && retained.has(variant(digest, rate)))) {
      seen.add(normalized);
      reused.push(citation);
      continue;
    }
    if (seen.has(normalized)) {
      skipped.push({ ...citation, reason: 'Duplicate passage' });
      continue;
    }
    if (memory && newMemories >= options.maxPassages) {
      skipped.push({ ...citation, reason: 'Reached passage limit' });
      continue;
    }
    const nextEvidence = { path: note.path, text: part.text };
    const nextPrompt = useModel ? prompt : compressPrompt(task, [...evidence, nextEvidence]);
    if (prose && !useModel) compressible.push({ digest, text: prose });
    if (bytes(packet(nextPrompt.text, [...blocks, block])) > budget) {
      skipped.push({ ...citation, reason: 'Exceeds byte budget' });
      continue;
    }
    blocks.push(block);
    if (memory) newMemories += 1;
    if (!useModel) evidence.push(nextEvidence);
    else modelSaved += bytes(part.text) - bytes(content);
    prompt = nextPrompt;
    retained.set(variant(digest, useModel ? rate : undefined), { id: note.id, revision: memoryRevision(note), digest,
      ...(useModel ? { rate } : {}) });
    seen.add(normalized);
    included.push({ ...citation, modelCompressed: Boolean(useModel) });
  }
  const markdown = prior.length && !blocks.length && !invalidated.length
    ? prompt.text + '\n'
    : packet(prompt.text, blocks);
  if (bytes(markdown) > budget) throw new VaultError('Increase the budget to fit the prompt and any update notices.');
  return {
    role, budget, used: bytes(markdown), markdown, included, reused, skipped, invalidated,
    compression: {
      original: bytes(task.trim()), reduced: bytes(prompt.text), removed: prompt.removed, modelSaved,
      reusedBytes: reused.reduce((total, passage) => total + passage.bytes, 0),
    },
    compressible,
    manifest: { version: 1, role, vault, passages: [...retained.values()].slice(-2000) },
  };
}

function memoryRevision(note) {
  return note.path.startsWith('roles/') && note.path.split('/').length > 2
    ? hashText(note.path + '\0' + note.revision)
    : note.revision;
}

function passageDigest(note, part) {
  return hashText(JSON.stringify([note.id, memoryRevision(note), part.heading, part.text]));
}

function variant(digest, rate) {
  return rate === undefined ? digest : digest + ':' + rate;
}

function compressibleProse(part) {
  const text = (part.heading ? part.text.split('\n').slice(1).join('\n') : part.text).trim();
  if (bytes(text) < 300 || /[`<>\[\]{}|]/.test(text) ||
      text.split('\n').some(line => /^(?: {4}|\t|\s*(?:[-*+#>]|\d+[.)]))/.test(line))) return null;
  return text;
}
