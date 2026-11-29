import assert from 'node:assert/strict';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { compileContext, lintVault } from '../../src/brain/context.js';
import { addEntry, brainRelationships, buildPacket, explainPacket, inspectBrain } from '../../src/brain/engine.js';
import { compressPrompt } from '../../src/brain/prompt.js';
import { parseNote, Vault } from '../../src/brain/vault.js';

const request = { role: 'reviewer', task: 'Review invitation expiry and retry behavior.' };
const fixture = () => new Vault(fileURLToPath(new URL('../../examples/vault', import.meta.url)));
const packetFor = (parameters = {}, notes = fixture().read().notes) =>
  compileContext(notes, { ...request, ...parameters }, '2026-11-29');

test('routes handoffs, inherits nested roles, and cites passages in a strict UTF-8 budget', () => {
  const packet = packetFor();
  assert.match(packet.markdown, /24 hours/);
  assert.match(packet.markdown, /Open checks/);
  assert.match(packet.markdown, /roles\/team\/team\.md/);
  assert.equal(packet.used, Buffer.byteLength(packet.markdown));
  assert.doesNotMatch(packetFor({ role: 'qa' }).markdown, /Open checks/);
  assert.match(packetFor({ role: 'qa' }).markdown, /roles\/team\/team\.md/);
  const small = packetFor({ task: 'Review invitation acceptance 例', budget: 1000 });
  assert.ok(small.used <= 1000);
  assert.ok(small.skipped.some(item => item.reason === 'Exceeds byte budget'));
});

test('elides exact saved prompt paragraphs with a source and leaves literal code intact', () => {
  const paragraph = fixture().read().notes.find(note => note.id === 'invitation-notes').body.trim().split('\n\n').at(-1);
  const task = 'Check invitation acceptance.\n\n' + paragraph;
  const packet = packetFor({ task });
  assert.equal(packet.compression.removed.length, 1);
  assert.match(packet.markdown, /\[Exact context from notes\/invitation-notes\.md\]/);
  assert.equal(packet.markdown.split(paragraph).length, 2);
  const fenced = 'Check the output.\r\n\r\n```md\r\n\r\n' + paragraph + '\r\n\r\n```';
  assert.equal(compressPrompt(fenced, [{ text: paragraph, path: 'notes/context.md' }]).text, fenced);
  assert.equal(compressPrompt(paragraph, [{ text: paragraph, path: 'notes/context.md' }]).text, paragraph);
});

test('same conversation suppresses unchanged passages and invalidates changed notes', () => {
  const original = packetFor();
  const next = packetFor({ previous: original.manifest });
  assert.ok(next.used < original.used / 2);
  assert.equal(next.included.length, 0);
  assert.equal(next.markdown.trim(), request.task);
  assert.equal(next.reused.length, original.included.length);
  assert.throws(() => packetFor({ previous: original.manifest, role: 'qa' }), /same vault, role/);
  const notes = fixture().read().notes.map(note => note.id === 'invite-contract'
    ? parseNote(note.id, note.path, note.raw.replace('24 hours', '48 hours')) : note);
  const updated = packetFor({ previous: next.manifest }, notes);
  assert.deepEqual(updated.invalidated, ['invite-contract']);
  assert.match(updated.markdown, /48 hours/);
  assert.match(updated.markdown, /Disregard earlier passages/);
});

test('drafts, expiry and transitive supersession keep obsolete context out', () => {
  const build = (id, fields, text) => parseNote(id, 'notes/' + id + '.md',
    '---\n' + fields + '\n---\n\n' + text);
  const notes = [
    ...fixture().read().notes.filter(note => note.id !== 'invite-contract'),
    build('old', 'kind: decision', 'Invitation expiry is 24 hours.'),
    build('middle', 'kind: decision\nstatus: superseded\nsupersedes: [old]', 'Invitation expiry is 48 hours.'),
    build('current', 'kind: decision\nsupersedes: [middle]', 'Invitation expiry is 72 hours.'),
    build('draft', 'status: draft', 'Invitation expiry is 12 hours.'),
    build('expired', 'expires: 2025-01-01', 'Invitation expiry is 18 hours.'),
  ];
  const packet = packetFor({}, notes);
  assert.match(packet.markdown, /72 hours/);
  assert.doesNotMatch(packet.markdown, /(?:24|48|12|18) hours/);
  assert.ok(lintVault({ notes, issues: [] }, '2026-11-29').some(issue => issue.id === 'expired'));
});

test('model compression is opt-in and never counts as exact retained evidence', () => {
  const first = packetFor({ rate: 0.5 });
  const modelText = new Map(first.compressible.map(item => [item.digest, 'Invitation acceptance should stay idempotent across browsers.']));
  const compact = packetFor({ rate: 0.5, modelText });
  assert.ok(compact.used < first.used);
  assert.match(compact.markdown, /LLMLingua-2 excerpt/);
  assert.match(compact.markdown, /24 hours/);
  const sameMode = packetFor({ rate: 0.5, previous: compact.manifest });
  assert.equal(sameMode.included.length, 0);
  const exactMode = packetFor({ previous: compact.manifest });
  assert.ok(exactMode.included.some(item => item.id === 'invitation-notes'));
});

test('writes connected roles and handoffs into the same vault and binds manifests to the vault', async () => {
  const root = mkdtempSync(join(tmpdir(), 'shared-brain-test-'));
  const other = mkdtempSync(join(tmpdir(), 'shared-brain-test-'));
  try {
    cpSync(fixture().root, root, { recursive: true });
    cpSync(fixture().root, other, { recursive: true });
    const role = addEntry(root, { kind: 'role', title: 'Frontend specialist', parent: 'implementer' });
    assert.equal(role.path, 'roles/frontend-specialist/frontend-specialist.md');
    assert.match(readFileSync(join(root, role.path), 'utf8'), /inherits: \["implementer"\]/);
    assert.match(readFileSync(join(root, 'roles/frontend-specialist/shared-knowledge.md'), 'utf8'), /share: "team"/);
    const originalMap = readFileSync(join(root, 'role.md'), 'utf8');
    addEntry(root, { kind: 'team' });
    assert.equal(readFileSync(join(root, 'role.md'), 'utf8'), originalMap);
    const handoff = addEntry(root, { kind: 'handoff', title: 'Frontend check', from: 'reviewer', to: 'frontend-specialist', summary: 'Check the repeat invitation action.' });
    const result = await buildPacket(root, { ...request, role: 'frontend-specialist' });
    assert.ok(result.included.some(item => item.path === handoff.path));
    assert.throws(() => addEntry(root, { kind: 'role', title: 'Frontend specialist', parent: '' }), /already uses/);
    const original = await buildPacket(root, request);
    await assert.rejects(() => buildPacket(other, { ...request, previous: original.manifest }), /same vault/);
    writeFileSync(join(root, 'notes', 'broken.md'), '---\nkind: typo\n---\n');
    assert.ok(inspectBrain(root).issues.some(item => item.id === 'broken'));
  } finally {
    for (const path of [root, other]) rmSync(path, { recursive: true, force: true });
  }
});

test('graph connects role inheritance and handoff participants from vault metadata', () => {
  const contents = new Map(fixture().read().notes.map(note => [note.path, note.raw]));
  const edges = brainRelationships(contents);
  assert.ok(edges.some(edge => edge.from === 'roles/qa/qa.md' && edge.to === 'roles/reviewer/reviewer.md' && edge.alias === 'Parent role'));
  assert.ok(edges.some(edge => edge.from === 'notes/invite-review.md' && edge.to === 'roles/implementer/implementer.md' && edge.alias === 'Handoff sender'));
  assert.ok(edges.some(edge => edge.from === 'notes/invite-review.md' && edge.to === 'roles/reviewer/reviewer.md' && edge.alias === 'Handoff recipient'));
});

test('role folders scope project notes and team sections while sharing selected memories', () => {
  const reviewer = packetFor();
  assert.match(reviewer.markdown, /before sign-off/);
  assert.match(reviewer.markdown, /against the first successful request/);
  assert.match(reviewer.markdown, /Mobile email previews/);
  assert.doesNotMatch(reviewer.markdown, /Forward behavior changes/);
  assert.doesNotMatch(reviewer.markdown, /cross-browser acceptance matrix/);
  const implementer = packetFor({ role: 'implementer' });
  assert.match(implementer.markdown, /Forward behavior changes/);
  assert.doesNotMatch(implementer.markdown, /before sign-off|against the first successful request/);
  const next = packetFor({ previous: reviewer.manifest });
  assert.ok(next.reused.some(item => item.id === 'roles/reviewer/project-context'));
  assert.equal(next.markdown.trim(), request.task);
});

test('legacy flat roles remain usable and folder notation disambiguates nested notes', () => {
  const root = mkdtempSync(join(tmpdir(), 'shared-brain-layout-'));
  try {
    cpSync(fixture().root, root, { recursive: true });
    mkdirSync(join(root, 'roles/reviewer/project'), { recursive: true });
    writeFileSync(join(root, 'roles/reviewer/project/Retry Notes.md'), '# Retry review\n\nRemember the first attempt.');
    writeFileSync(join(root, 'roles/reviewer/reviewer.md'), '# Reviewer\n\nSee [[project/Retry Notes]].');
    writeFileSync(join(root, 'roles/reviewer.md'), '# Legacy reviewer');
    writeFileSync(join(root, 'roles/legacy.md'), '# Legacy role\n\nUse the checked-in instructions.');
    const vault = new Vault(root).read();
    assert.equal(vault.notes.find(item => item.id === 'reviewer').path, 'roles/reviewer/reviewer.md');
    assert.ok(vault.issues.some(issue => issue.message.includes('Both role profiles exist')));
    assert.ok(!lintVault(vault).some(issue => issue.message.includes('Retry Notes')));
    const packet = packetFor({}, vault.notes);
    assert.ok(packet.included.some(item => item.id === 'roles/reviewer/project/Retry Notes'));
    assert.match(packetFor({ role: 'legacy' }, vault.notes).markdown, /checked-in instructions/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('retrieval settings gate notes, follow links and cap additions without cutting role guidance', () => {
  const retrieval = { ranking: 'task', linkDepth: 0, maxPassages: 1, includeSources: false, includeHandoffs: false };
  const packet = packetFor({ retrieval });
  assert.equal(packet.included.filter(citation => !citation.path.startsWith('roles/') && citation.path !== 'role.md').length, 1);
  assert.ok(packet.included.some(citation => citation.path === 'role.md'));
  assert.ok(packet.skipped.some(citation => citation.reason === 'Reached passage limit'));
  assert.ok(!packet.markdown.includes('Open checks'));
  assert.ok(!packet.included.some(citation => citation.path.startsWith('sources/')));
  assert.throws(() => packetFor({ retrieval: { ...retrieval, linkDepth: 7 } }), /valid retrieval settings/);

  const notes = [
    parseNote('runner', 'roles/runner/runner.md', '# Runner'),
    parseNote('one', 'notes/one.md', 'Cucumber [[two]]'),
    parseNote('two', 'notes/two.md', 'Green [[three]]'),
    parseNote('three', 'notes/three.md', 'Purple fruit'),
  ];
  for (const linkDepth of [0, 1, 2]) {
    const expanded = packetFor({ role: 'runner', task: 'cucumber', retrieval: { ...retrieval, linkDepth, maxPassages: 10 } }, notes);
    assert.equal(expanded.included.length, 1 + linkDepth);
  }
});

test('a selected note takes priority without bypassing role visibility', () => {
  const note = 'roles/runner/runbook.md';
  const notes = [
    parseNote('runner', 'roles/runner/runner.md', '# Runner\n\nOperate services.'),
    parseNote('reviewer', 'roles/reviewer/reviewer.md', '# Reviewer\n\nReview changes.'),
    parseNote('roles/runner/runbook', note, 'Follow the runbook. This procedure links to [[fallback]].'),
    parseNote('fallback', 'notes/fallback.md', 'Use the standby cluster.'),
    parseNote('another', 'notes/another.md', 'Cucumber inventory.'),
  ];
  const retrieval = { ranking: 'task', linkDepth: 1, maxPassages: 1, includeSources: true, includeHandoffs: true };
  const first = packetFor({ role: 'runner', task: 'Cucumber', focusPath: note, retrieval }, notes);
  assert.ok(first.included.some(citation => citation.path === note && citation.reasons.includes('Selected from the vault')));
  assert.ok(!first.included.some(citation => citation.path === 'notes/another.md'));
  const linked = packetFor({ role: 'runner', task: 'Cucumber', focusPath: note, retrieval: { ...retrieval, maxPassages: 4 } }, notes);
  assert.ok(linked.included.some(citation => citation.path === 'notes/fallback.md'));
  assert.throws(() => packetFor({ focusPath: note }, notes), /outside this role/);
});

test('reasoning model settings reject invalid sampling parameters before spawning Python', async () => {
  await assert.rejects(() => explainPacket({
    included: 1, reused: 0, modelSaved: 0, trimmedBytes: 0, packetBytes: 120,
    sources: [], temperature: 1.8, topP: 0.9, maxOutputTokens: 100,
  }, 'unused.py'), /valid temperature/);
});
