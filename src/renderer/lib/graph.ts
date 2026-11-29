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
  return `hsl(${hue} 63% 49%)`;
}

export function labelColor(hue: number, words: number, dark: boolean): string {
  const weight = Math.min(1, Math.log1p(words) / Math.log1p(1200));
  const lightness = dark ? 63 + 30 * weight : 42 - 26 * weight;
  return `hsl(${hue} 22% ${lightness}%)`;
}
