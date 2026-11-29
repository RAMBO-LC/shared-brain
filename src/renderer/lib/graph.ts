import type { LinkEdge } from '@shared/types';

export function profileRole(path: string): string | undefined {
  return /^roles\/([^/]+)(?:\/\1)?\.md$/.exec(path)?.[1];
}

export function graphIndex(edges: LinkEdge[]) {
  const neighbors = new Map<string, Set<string>>();
  const explicit = new Map<string, Set<string>>();
  const nearbyRoles = new Map<string, Set<string>>();
  function add(map: Map<string, Set<string>>, path: string, value: string) {
    const bucket = map.get(path) ?? new Set<string>();
    bucket.add(value);
    map.set(path, bucket);
  }
  for (const { from, to, roleId } of edges) {
    if (!to || from === to) continue;
    add(neighbors, from, to);
    add(neighbors, to, from);
    if (roleId) add(explicit, from, roleId);
    const fromRole = profileRole(from);
    const toRole = profileRole(to);
    if (fromRole) add(nearbyRoles, to, fromRole);
    if (toRole) add(nearbyRoles, from, toRole);
  }
  return {
    neighbors,
    rolesFor(path: string): string[] {
      const profile = profileRole(path);
      if (profile) return [profile];
      if (path === 'role.md') return [];
      return [...(explicit.get(path) ?? nearbyRoles.get(path) ?? [])].sort();
    },
  };
}

export function graphNeighborhood(center: string, depth: number, neighbors: Map<string, Set<string>>) {
  const visited = new Set([center]);
  let frontier = [center];
  for (let hop = 0; hop < depth && frontier.length; hop += 1) {
    const next: string[] = [];
    for (const path of frontier) {
      for (const neighbor of neighbors.get(path) ?? []) {
        if (visited.has(neighbor)) continue;
        visited.add(neighbor);
        next.push(neighbor);
      }
    }
    frontier = next;
  }
  return visited;
}

export function graphColors(roles: string[]) {
  const hues = [211, 282, 157, 24, 331, 53, 178, 253, 3, 97, 191, 310];
  const assigned = new Set<number>();
  return new Map(roles.map(role => {
    let hash = 0;
    for (const letter of role) hash = (Math.imul(31, hash) + letter.charCodeAt(0)) >>> 0;
    let slot = hash % hues.length;
    while (assigned.size < hues.length && assigned.has(slot)) slot = (slot + 1) % hues.length;
    const hue = assigned.size < hues.length ? hues[slot]! : hash % 360;
    assigned.add(slot);
    return [role, hue];
  }));
}

export function roleColor(hue: number): string {
  return `hsl(${hue} 53% 51%)`;
}

export function labelColor(hue: number, words: number, dark: boolean): string {
  const weight = Math.min(1, Math.log1p(words) / Math.log1p(1200));
  const lightness = dark ? 63 + 30 * weight : 42 - 26 * weight;
  return `hsl(${hue} 22% ${lightness}%)`;
}

export type GraphLayout = 'roles' | 'links';
export interface PlotPoint { x: number; y: number }
export interface PlotSeed extends PlotPoint { group: string; anchor: PlotPoint }
interface PlotEntry { path: string; roles: string[] }

function linkedGroups(entries: PlotEntry[], neighbors: Map<string, Set<string>>): Map<string, string> {
  const remaining = new Set(entries.map(entry => entry.path).sort());
  const groups = new Map<string, string>();
  for (const root of remaining) {
    const queue = [root];
    remaining.delete(root);
    for (const path of queue) {
      groups.set(path, root);
      for (const next of neighbors.get(path) ?? []) {
        if (remaining.delete(next)) queue.push(next);
      }
    }
  }
  return groups;
}

/** Stable seeds give roles visual territory before any spring forces run. */
export function seedGraph(
  entries: PlotEntry[], neighbors: Map<string, Set<string>>, layout: GraphLayout,
): Map<string, PlotSeed> {
  const components = linkedGroups(entries, neighbors);
  const counts = new Map<string, number>();
  for (const component of components.values()) counts.set(component, (counts.get(component) ?? 0) + 1);
  const buckets = new Map<string, PlotEntry[]>();
  const sorted = [...entries].sort((a, b) => a.path.localeCompare(b.path));
  for (const entry of sorted) {
    const component = components.get(entry.path)!;
    const linked = (counts.get(component) ?? 0) > 1 ? 'component:' + component : 'unlinked';
    const group = layout === 'links' ? linked
      : entry.roles.length === 1 ? 'role:' + entry.roles[0]
        : entry.roles.length > 1 || entry.path === 'role.md' ? 'shared' : linked;
    const bucket = buckets.get(group) ?? [];
    bucket.push(entry);
    buckets.set(group, bucket);
  }

  const primary = buckets.has('shared') ? 'shared'
    : layout === 'links' ? [...buckets].sort((a, b) => b[1].length - a[1].length)[0]?.[0] : undefined;
  const result = new Map<string, PlotSeed>();
  const others = [...buckets].filter(([group]) => group !== primary);
  const largest = Math.max(1, ...[...buckets.values()].map(bucket => bucket.length));
  const orbit = Math.max(170, Math.min(10, others.length) * 35, 105 + Math.sqrt(largest) * 25);
  const anchors = new Map<string, PlotPoint>();
  if (primary) anchors.set(primary, { x: 0, y: 0 });
  const circumference = Math.min(others.length, 10);
  for (const [index, [group]] of others.entries()) {
    const ring = Math.floor(index / 10);
    const angle = (index % 10) * 2 * Math.PI / circumference - Math.PI / 2 + ring * 0.26;
    const distance = (others.length === 1 && !primary ? 0 : orbit) + ring * 200;
    anchors.set(group, { x: Math.cos(angle) * distance, y: Math.sin(angle) * distance * 0.85 });
  }
  for (const [group, bucket] of buckets) {
    const anchor = anchors.get(group)!;
    const hub = bucket.find(entry => entry.path === 'role.md' || profileRole(entry.path)) ??
      [...bucket].sort((a, b) => (neighbors.get(b.path)?.size ?? 0) - (neighbors.get(a.path)?.size ?? 0))[0]!;
    result.set(hub.path, { ...anchor, anchor, group });
    let index = 0;
    for (const entry of bucket) {
      if (entry === hub) continue;
      const angle = index * 2.399963 + 0.55;
      const distance = 66 + 32 * Math.sqrt(index++);
      result.set(entry.path, {
        x: anchor.x + Math.cos(angle) * distance,
        y: anchor.y + Math.sin(angle) * distance,
        anchor,
        group,
      });
    }
  }
  return result;
}
