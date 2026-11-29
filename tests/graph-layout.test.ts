import { describe, expect, it } from 'vitest';
import { seedGraph } from '../src/renderer/lib/graph';

const reviewer = 'roles/reviewer/reviewer.md';
const implementer = 'roles/implementer/implementer.md';
const reviewTask = 'roles/reviewer/project-context.md';
const evidence = 'notes/invite-contract.md';

const entries = [
  { path: reviewer, roles: ['reviewer'] },
  { path: reviewTask, roles: ['reviewer'] },
  { path: implementer, roles: ['implementer'] },
  { path: evidence, roles: ['reviewer', 'implementer'] },
  { path: 'role.md', roles: [] },
  { path: 'notes/unlinked-a.md', roles: [] },
  { path: 'notes/unlinked-b.md', roles: [] },
];
const neighbors = new Map([
  [reviewer, new Set([reviewTask, evidence])],
  [reviewTask, new Set([reviewer])],
  [evidence, new Set([reviewer, implementer])],
  [implementer, new Set([evidence])],
]);

describe('graph layout', () => {
  it('groups role notes while anchoring shared knowledge independently', () => {
    const graph = seedGraph(entries, neighbors, 'roles');
    expect(graph.get(reviewer)?.anchor).toEqual(graph.get(reviewTask)?.anchor);
    expect(graph.get(reviewer)?.anchor).not.toEqual(graph.get(implementer)?.anchor);
    expect(graph.get(evidence)?.anchor).toEqual(graph.get('role.md')?.anchor);
    expect(graph.get(reviewTask)).not.toEqual(graph.get(reviewer));
    expect(seedGraph([...entries].reverse(), neighbors, 'roles')).toEqual(graph);
  });

  it('keeps each linked component together and packs unlinked notes separately', () => {
    const graph = seedGraph(entries, neighbors, 'links');
    expect(graph.get(reviewTask)?.group).toEqual(graph.get(implementer)?.group);
    expect(graph.get('notes/unlinked-a.md')?.group).toEqual(graph.get('notes/unlinked-b.md')?.group);
    expect(graph.get('notes/unlinked-a.md')?.anchor).not.toEqual(graph.get(reviewTask)?.anchor);
  });
});
