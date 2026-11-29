import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowUpRight, Crosshair, Maximize2, PanelRight, Search, X } from 'lucide-react';
import { graphColors, graphIndex, graphNeighborhood, labelColor, profileRole, roleColor } from '../../lib/graph';
import { isToolTab, type GraphDepth } from '../../store/types';
import { useStore } from '../../store/useStore';
import { IconButton } from '../ui/IconButton';

interface SimNode {
  path: string;
  title: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  titleWords: number;
  hues: number[];
}

interface SimEdge {
  from: number;
  to: number;
}

interface Point {
  x: number;
  y: number;
}

interface View extends Point {
  scale: number;
}

const MAX_NODES = 500;

function tick(nodes: SimNode[], edges: SimEdge[], alpha: number, pinned: SimNode | null): void {
  for (const [index, first] of nodes.entries()) {
    for (let other = index + 1; other < nodes.length; other += 1) {
      const second = nodes[other]!;
      const dx = first.x - second.x || 0.01;
      const dy = first.y - second.y || 0.01;
      const distanceSquared = dx * dx + dy * dy;
      if (distanceSquared > 160_000) continue;
      const distance = Math.sqrt(distanceSquared);
      const spacing = first.radius + second.radius + 9;
      const force = (4600 / Math.max(100, distanceSquared) + Math.max(0, spacing - distance) * 0.11) * alpha / distance;
      first.vx += dx * force;
      first.vy += dy * force;
      second.vx -= dx * force;
      second.vy -= dy * force;
    }
  }
  for (const edge of edges) {
    const first = nodes[edge.from]!;
    const second = nodes[edge.to]!;
    const dx = second.x - first.x;
    const dy = second.y - first.y;
    const distance = Math.hypot(dx, dy) || 1;
    const force = (distance - 108) * 0.025 * alpha / distance;
    first.vx += dx * force;
    first.vy += dy * force;
    second.vx -= dx * force;
    second.vy -= dy * force;
  }
  for (const node of nodes) {
    if (node === pinned) {
      node.vx = 0;
      node.vy = 0;
      continue;
    }
    node.vx = Math.max(-14, Math.min(14, (node.vx - node.x * 0.0015 * alpha) * 0.79));
    node.vy = Math.max(-14, Math.min(14, (node.vy - node.y * 0.0015 * alpha) * 0.79));
    node.x += node.vx;
    node.y += node.vy;
  }
}

export function GraphView({ paneId, visible }: { paneId: string; visible: boolean }) {
  const allNodes = useStore(state => state.links.nodes);
  const allEdges = useStore(state => state.links.edges);
  const scope = useStore(state => state.ui.graphScopes[paneId]);
  const fallback = useStore(state => state.workspace.panes.find(pane => pane.id === paneId)
    ?.tabs.slice().reverse().find(tab => !isToolTab(tab)) ?? null);
  const setGraphScope = useStore(state => state.setGraphScope);
  const openNote = useStore(state => state.openNote);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const fitRef = useRef<(() => void) | null>(null);
  const focusRef = useRef<((path: string | null, pan?: boolean) => void) | null>(null);
  const selectionRef = useRef<string | null>(null);
  const [query, setQuery] = useState('');
  const [inspector, setInspector] = useState(false);
  const [filter, setFilter] = useState('');
  const [locate, setLocate] = useState(0);

  const byPath = useMemo(() => new Map(allNodes.map(node => [node.path, node])), [allNodes]);
  const knowledge = useMemo(() => graphIndex(allEdges), [allEdges]);
  const roles = useMemo(() => [...new Set(allNodes.map(node => profileRole(node.path))
    .filter((role): role is string => !!role))].sort(), [allNodes]);
  const colors = useMemo(() => graphColors(roles), [roles]);
  const picked = scope ? scope.path : fallback;
  const selected = picked ? byPath.get(picked) : undefined;
  const activePath = selected?.path ?? null;
  const depth = activePath ? scope?.depth ?? 0 : 0;
  const scopeCenter = depth ? activePath : null;
  const available = useMemo(() => {
    const around = scopeCenter ? graphNeighborhood(scopeCenter, depth, knowledge.neighbors) : null;
    return allNodes.filter(node => (!around || around.has(node.path)) &&
      (!filter || knowledge.rolesFor(node.path).includes(filter)));
  }, [allNodes, depth, filter, knowledge, scopeCenter]);
  const capped = useMemo(() => available.length > MAX_NODES ? [...available]
    .sort((a, b) => b.linkCount - a.linkCount || a.path.localeCompare(b.path)).slice(0, MAX_NODES)
    : available, [available]);
  const extra = activePath && !capped.some(node => node.path === activePath)
    ? available.find(node => node.path === activePath)
    : undefined;

  const { nodes: initialNodes, edges } = useMemo(() => {
    const layoutNodes = extra ? [...capped.slice(0, MAX_NODES - 1), extra] : capped;
    const index = new Map<string, number>();
    const simNodes: SimNode[] = layoutNodes.map((node, order) => {
      index.set(node.path, order);
      const angle = (order * 2.399963) % (Math.PI * 2);
      const spread = layoutNodes.length === 1 ? 0 : 55 + Math.sqrt(order + 1) * 21;
      return {
        path: node.path,
        title: node.path === 'role.md' ? 'Team role map' : node.title,
        x: Math.cos(angle) * spread,
        y: Math.sin(angle) * spread,
        vx: 0,
        vy: 0,
        radius: 7,
        titleWords: node.contextWords,
        hues: knowledge.rolesFor(node.path).flatMap(role => {
          const hue = colors.get(role);
          return hue === undefined ? [] : [hue];
        }),
      };
    });

    const simEdges: SimEdge[] = [];
    const seenEdges = new Set<string>();
    for (const edge of allEdges) {
      if (!edge.to) continue;
      const from = index.get(edge.from);
      const to = index.get(edge.to);
      if (from === undefined || to === undefined || from === to) continue;
      const key = from < to ? `${from}:${to}` : `${to}:${from}`;
      if (seenEdges.has(key)) continue;
      seenEdges.add(key);
      simEdges.push({ from, to });
    }

    return { nodes: simNodes, edges: simEdges };
  }, [allEdges, capped, colors, extra, knowledge]);

  const shownCount = initialNodes.length;

  useEffect(() => {
    const canvas = canvasRef.current;
    const element = stageRef.current;
    if (!canvas || !element || shownCount === 0) return;
    const stage = element;
    const context = canvas.getContext('2d');
    if (!context) return;

    // Copy the initial layout. Effect re-runs must never mutate React's memoized data.
    const nodes = initialNodes.map(node => ({ ...node }));
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let hasSize = false;
    let width = Math.max(1, stage.clientWidth);
    let height = Math.max(1, stage.clientHeight);
    let dpr = Math.min(2.5, window.devicePixelRatio || 1);
    const view: View = { x: width / 2, y: height / 2, scale: 1 };
    let targetView: View = { ...view };
    let frame = 0;
    let lastFrame = 0;
    let physicsTime = 0;
    let alpha = reducedMotion ? 0 : 0.88;
    let hoveredPath: string | null = null;
    let gesture: { pointer: number; start: Point; pan: Point; offset: Point; node: SimNode | null; moved: boolean } | null = null;

    function palette() {
      const root = document.documentElement;
      const style = getComputedStyle(root);
      return {
        dark: root.dataset.theme === 'dark',
        accent: style.getPropertyValue('--accent').trim(),
        neutral: style.getPropertyValue('--text-faint').trim(),
        border: style.getPropertyValue('--background-modifier-border-strong').trim(),
        surface: style.getPropertyValue('--background-primary').trim(),
        team: style.getPropertyValue('--color-cyan').trim(),
        font: style.getPropertyValue('--font-ui').trim() || 'sans-serif',
      };
    }
    let theme = palette();
    if (reducedMotion) {
      for (let step = 0; step < 24; step += 1) tick(nodes, edges, 0.7, null);
    }

    const toWorld = (x: number, y: number): { x: number; y: number } => ({
      x: (x - view.x) / view.scale,
      y: (y - view.y) / view.scale,
    });

    const fit = (immediate = false): void => {
      if (nodes.length === 0) return;
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      for (const node of nodes) {
        minX = Math.min(minX, node.x - node.radius);
        minY = Math.min(minY, node.y - node.radius);
        maxX = Math.max(maxX, node.x + node.radius);
        maxY = Math.max(maxY, node.y + node.radius);
      }
      const spanX = Math.max(40, maxX - minX);
      const spanY = Math.max(40, maxY - minY);
      const scale = Math.max(
        0.18,
        Math.min(2, Math.min((width - 90) / spanX, (height - 90) / spanY)),
      );
      const centerX = (minX + maxX) / 2;
      const centerY = (minY + maxY) / 2;
      targetView = { scale, x: width / 2 - centerX * scale, y: height / 2 - centerY * scale };
      if (immediate || reducedMotion) Object.assign(view, targetView);
    };

    const draw = (): void => {
      context.setTransform(dpr, 0, 0, dpr, 0, 0);
      context.clearRect(0, 0, width, height);
      context.fillStyle = theme.surface;
      context.fillRect(0, 0, width, height);
      context.save();
      context.translate(view.x, view.y);
      context.scale(view.scale, view.scale);

      context.lineWidth = 1 / view.scale;
      context.strokeStyle = theme.border;
      context.beginPath();
      for (const edge of edges) {
        const first = nodes[edge.from]!;
        const second = nodes[edge.to]!;
        context.moveTo(first.x, first.y);
        context.lineTo(second.x, second.y);
      }
      context.stroke();

      const focused = hoveredPath ?? selectionRef.current;
      if (focused) {
        context.strokeStyle = theme.accent;
        context.globalAlpha = 0.75;
        context.beginPath();
        for (const edge of edges) {
          const first = nodes[edge.from]!;
          const second = nodes[edge.to]!;
          if (first.path !== focused && second.path !== focused) continue;
          context.moveTo(first.x, first.y);
          context.lineTo(second.x, second.y);
        }
        context.stroke();
        context.globalAlpha = 1;
      }

      const radius = Math.max(6 / view.scale, Math.min(10 / view.scale, 7));
      for (const node of nodes) {
        context.beginPath();
        context.arc(node.x, node.y, radius, 0, Math.PI * 2);
        const hue = node.hues[0];
        context.fillStyle = node.path === 'role.md' ? theme.team
          : hue !== undefined && node.hues.length === 1 ? roleColor(hue) : theme.neutral;
        context.fill();
        context.lineWidth = 1.5 / view.scale;
        context.strokeStyle = theme.surface;
        context.stroke();
        if (node.hues.length > 1) {
          context.lineWidth = 2 / view.scale;
          for (const [i, hue] of node.hues.entries()) {
            context.beginPath();
            context.arc(node.x, node.y, radius, i * 2 * Math.PI / node.hues.length, (i + 1) * 2 * Math.PI / node.hues.length);
            context.strokeStyle = roleColor(hue);
            context.stroke();
          }
        }
        if (node.path === focused) {
          context.beginPath();
          context.arc(node.x, node.y, radius + 4 / view.scale, 0, Math.PI * 2);
          context.lineWidth = 1.5 / view.scale;
          context.strokeStyle = theme.accent;
          context.stroke();
        }
      }

      const showAllLabels = nodes.length <= 36 || view.scale > 1.15;
      const fontSize = 14 / view.scale;
      context.font = `${fontSize}px ${theme.font}`;
      context.textAlign = 'center';
      context.textBaseline = 'bottom';
      const labelBounds: Array<{ x: number; y: number; width: number }> = [];
      const labelNodes = focused ? [...nodes.filter(node => node.path === focused), ...nodes.filter(node => node.path !== focused)] : nodes;
      for (const node of labelNodes) {
        if (!showAllLabels && node.path !== focused && node.path !== 'role.md' && !profileRole(node.path)) continue;
        const label = node.title.length > 34 ? `${node.title.slice(0, 33)}…` : node.title;
        const width = context.measureText(label).width;
        const y = node.y - radius - (node.path === focused ? 8 : 5) / view.scale;
        if (labelBounds.some(box => Math.abs(box.x - node.x) < (box.width + width) / 2 + 3 / view.scale &&
          Math.abs(box.y - y) < fontSize)) continue;
        labelBounds.push({ x: node.x, y, width });
        context.fillStyle = labelColor(node.hues.length === 1 ? node.hues[0]! : 210, node.titleWords, theme.dark);
        context.fillText(label, node.x, y);
      }

      context.restore();
    };

    const nodeAt = (screenX: number, screenY: number): SimNode | null => {
      const world = toWorld(screenX, screenY);
      let best: SimNode | null = null;
      let bestDistance = Infinity;
      for (const node of nodes) {
        const dx = node.x - world.x;
        const dy = node.y - world.y;
        const distance = Math.sqrt(dx * dx + dy * dy);
        const limit = Math.max(node.radius, 9 / view.scale) + 4 / view.scale;
        if (distance <= limit && distance < bestDistance) {
          best = node;
          bestDistance = distance;
        }
      }
      return best;
    };

    const resize = (): void => {
      const rect = stage.getBoundingClientRect();
      width = Math.max(1, rect.width);
      height = Math.max(1, rect.height);
      hasSize = true;
      dpr = Math.min(2.5, window.devicePixelRatio || 1);
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
    };

    function schedule() {
      if (!frame) frame = requestAnimationFrame(update);
    }

    function update(now: number) {
      frame = 0;
      if (!stage.clientWidth || !stage.clientHeight) { lastFrame = 0; return; }
      const elapsed = lastFrame ? Math.min(34, now - lastFrame) : 17;
      lastFrame = now;
      const animating = alpha > 0.018;
      if (animating) {
        physicsTime = Math.min(34, physicsTime + elapsed);
        if (physicsTime >= 16) {
          physicsTime -= 16;
          tick(nodes, edges, alpha, gesture?.moved ? gesture.node : null);
          alpha *= gesture?.moved && gesture.node ? 0.992 : 0.94;
        }
      }
      const movingCamera = Math.abs(targetView.x - view.x) > 0.15 || Math.abs(targetView.y - view.y) > 0.15 ||
        Math.abs(targetView.scale - view.scale) > 0.0004;
      if (movingCamera && !reducedMotion) {
        const ease = 1 - Math.exp(-elapsed / 52);
        view.x += (targetView.x - view.x) * ease;
        view.y += (targetView.y - view.y) * ease;
        view.scale += (targetView.scale - view.scale) * ease;
      } else {
        Object.assign(view, targetView);
      }
      draw();
      if (animating || movingCamera && !reducedMotion) schedule();
      else lastFrame = 0;
    }

    const observer = new ResizeObserver(() => {
      if (!stage.clientWidth || !stage.clientHeight) return;
      if (!hasSize) {
        resize();
        fit(true);
        schedule();
        return;
      }
      const previousWidth = width;
      const previousHeight = height;
      resize();
      const dx = (width - previousWidth) / 2;
      const dy = (height - previousHeight) / 2;
      view.x += dx;
      view.y += dy;
      targetView.x += dx;
      targetView.y += dy;
      schedule();
    });
    observer.observe(stage);

    if (stage.clientWidth && stage.clientHeight) {
      resize();
      fit(true);
      draw();
    }
    schedule();
    fitRef.current = () => {
      fit();
      schedule();
    };

    const themeObserver = new MutationObserver(() => {
      theme = palette();
      schedule();
    });
    themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'style'] });

    focusRef.current = (path, pan) => {
      selectionRef.current = path;
      const node = pan && nodes.find(item => item.path === path);
      if (node) {
        const scale = Math.max(view.scale, 0.9);
        targetView = { scale, x: width / 2 - node.x * scale, y: height / 2 - node.y * scale };
      }
      schedule();
    };

    const position = (event: MouseEvent): Point => {
      const rect = canvas.getBoundingClientRect();
      return { x: event.clientX - rect.left, y: event.clientY - rect.top };
    };

    const onPointerDown = (event: PointerEvent): void => {
      if (event.button !== 0 || gesture) return;
      const point = position(event);
      const node = nodeAt(point.x, point.y);
      const world = toWorld(point.x, point.y);
      targetView = { ...view };
      gesture = {
        pointer: event.pointerId,
        start: point,
        pan: { x: view.x, y: view.y },
        offset: { x: node ? node.x - world.x : 0, y: node ? node.y - world.y : 0 },
        node,
        moved: false,
      };
      canvas.setPointerCapture(event.pointerId);
      canvas.style.cursor = 'grabbing';
    };

    const onPointerMove = (event: PointerEvent): void => {
      const point = position(event);
      if (gesture?.pointer === event.pointerId) {
        const dx = point.x - gesture.start.x;
        const dy = point.y - gesture.start.y;
        if (!gesture.moved && Math.hypot(dx, dy) < 4) return;
        gesture.moved = true;
        if (gesture.node) {
          const world = toWorld(point.x, point.y);
          gesture.node.x = world.x + gesture.offset.x;
          gesture.node.y = world.y + gesture.offset.y;
          if (reducedMotion) tick(nodes, edges, 0.18, gesture.node);
          else alpha = Math.max(0.55, alpha);
        } else {
          view.x = targetView.x = gesture.pan.x + dx;
          view.y = targetView.y = gesture.pan.y + dy;
        }
        schedule();
        return;
      }
      const node = nodeAt(point.x, point.y);
      if ((node?.path ?? null) !== hoveredPath) {
        hoveredPath = node?.path ?? null;
        canvas.style.cursor = node ? 'pointer' : 'grab';
        schedule();
      }
    };

    const onPointerLeave = () => {
      if (gesture) return;
      hoveredPath = null;
        schedule();
    };

    const finishGesture = (event: PointerEvent): void => {
      if (gesture?.pointer !== event.pointerId) return;
      const { node, moved } = gesture;
      gesture = null;
      if (canvas.hasPointerCapture(event.pointerId)) canvas.releasePointerCapture(event.pointerId);
      canvas.style.cursor = 'grab';
      if (node && moved && !reducedMotion) {
        alpha = Math.max(0.45, alpha);
        schedule();
      }
      if (event.type === 'pointerup' && node && !moved) {
        const currentDepth = useStore.getState().ui.graphScopes[paneId]?.depth ?? 0;
        setGraphScope(paneId, node.path, currentDepth);
        setInspector(true);
        setQuery('');
      }
    };

    const onWheel = (event: WheelEvent): void => {
      event.preventDefault();
      const point = position(event);
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? height : 1;
      const scale = Math.max(0.15, Math.min(3.5, targetView.scale * Math.exp(-event.deltaY * unit * 0.0015)));
      const factor = scale / targetView.scale;
      targetView = {
        scale,
        x: point.x - (point.x - targetView.x) * factor,
        y: point.y - (point.y - targetView.y) * factor,
      };
      schedule();
    };

    canvas.addEventListener('pointerdown', onPointerDown);
    canvas.addEventListener('pointermove', onPointerMove);
    canvas.addEventListener('pointerup', finishGesture);
    canvas.addEventListener('pointercancel', finishGesture);
    canvas.addEventListener('lostpointercapture', finishGesture);
    canvas.addEventListener('pointerleave', onPointerLeave);
    canvas.addEventListener('wheel', onWheel, { passive: false });

    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      themeObserver.disconnect();
      canvas.removeEventListener('pointerdown', onPointerDown);
      canvas.removeEventListener('pointermove', onPointerMove);
      canvas.removeEventListener('pointerup', finishGesture);
      canvas.removeEventListener('pointercancel', finishGesture);
      canvas.removeEventListener('lostpointercapture', finishGesture);
      canvas.removeEventListener('pointerleave', onPointerLeave);
      canvas.removeEventListener('wheel', onWheel);
      fitRef.current = null;
      focusRef.current = null;
    };
  }, [initialNodes, edges, shownCount, paneId, setGraphScope]);

  const lastLocate = useRef(0);
  useEffect(() => {
    const shouldPan = locate !== lastLocate.current;
    lastLocate.current = locate;
    focusRef.current?.(activePath, shouldPan);
  }, [activePath, initialNodes, locate]);

  const searchTerm = query.trim().toLocaleLowerCase();
  const matches = searchTerm ? allNodes.filter(node =>
    node.title.toLocaleLowerCase().includes(searchTerm) || node.path.toLocaleLowerCase().includes(searchTerm)).slice(0, 30) : [];
  const related = activePath ? [...(knowledge.neighbors.get(activePath) ?? [])]
    .map(path => byPath.get(path)).filter(node => node !== undefined)
    .sort((a, b) => a.title.localeCompare(b.title)) : [];
  function select(path: string) {
    if (filter && !knowledge.rolesFor(path).includes(filter)) setFilter('');
    setGraphScope(paneId, path, depth);
    setInspector(true);
    setQuery('');
    setLocate(value => value + 1);
  }

  return (
    <div className="graph-tab" role="tabpanel" aria-label="Graph view" hidden={!visible}>
      <div className="graph-toolbar" role="group" aria-label="Graph controls">
        <form className="graph-search" role="search" onSubmit={event => {
          event.preventDefault();
          if (matches[0]) select(matches[0].path);
        }}>
          <Search size={16} aria-hidden="true" />
          <input type="search" aria-label="Find a note in the graph" placeholder="Find a note" value={query}
            onChange={event => { setQuery(event.target.value); setInspector(true); }} />
        </form>
        {roles.length > 0 && (
          <select aria-label="Filter by role" className="graph-control" value={filter} onChange={event => {
            setFilter(event.target.value);
            if (depth) setGraphScope(paneId, activePath, 0);
          }}>
            <option value="">All roles</option>
            {roles.map(role => <option key={role} value={role}>{role}</option>)}
          </select>
        )}
        <select aria-label="Connection depth" className="graph-control" value={depth}
          disabled={!activePath} onChange={event => {
            setFilter('');
            setGraphScope(paneId, activePath, Number(event.target.value) as GraphDepth);
          }}>
          <option value={0}>Whole graph</option><option value={1}>Direct links</option><option value={2}>Two hops</option>
        </select>
        <span className="graph-count">{shownCount}{available.length > shownCount ? ` of ${available.length}` : ''} notes</span>
        <IconButton label="Fit graph to view" onClick={() => fitRef.current?.()}>
          <Maximize2 size={16} />
        </IconButton>
        <IconButton label="Toggle graph inspector" active={inspector} onClick={() => setInspector(value => !value)}>
          <PanelRight size={17} />
        </IconButton>
      </div>
      <div className="graph-workbench">
        <div className="graph-stage" ref={stageRef}>
          {shownCount ? (
            <>
              <canvas ref={canvasRef} className="graph-canvas" aria-label="Force-directed link graph" role="img" />
              <div className="graph-caption">
                <span>More label contrast means more words.</span>
                <div className="graph-caption-roles" aria-label="Role colors">
                  {roles.slice(0, 6).map(role => (
                    <span key={role}><i style={{ background: roleColor(colors.get(role) ?? 210) }} />{role}</span>
                  ))}
                </div>
              </div>
            </>
          ) : <div className="graph-empty">No notes match this graph view.</div>}
        </div>
        {inspector && (
          <aside className="graph-inspector" aria-label={searchTerm ? 'Graph search results' : 'Graph inspector'}>
            <div className="graph-inspector-header">
              <h2>{searchTerm ? 'Search results' : 'Connections'}</h2>
              <IconButton label="Close graph inspector" onClick={() => { setInspector(false); setQuery(''); }}><X size={16} /></IconButton>
            </div>
            {searchTerm ? (
              matches.length ? <ul className="graph-note-list">{matches.map(node => (
                <li key={node.path}><button type="button" onClick={() => select(node.path)}>
                  <strong>{node.title}</strong><small>{node.path}</small>
                </button></li>
              ))}</ul> : <p>No notes match your search.</p>
            ) : selected ? (
              <>
                <h3>{selected.path === 'role.md' ? 'Team role map' : selected.title}</h3>
                <p className="graph-note-path">{selected.path}</p>
                <p>{selected.contextWords.toLocaleString()} words · {related.length} linked {related.length === 1 ? 'note' : 'notes'}</p>
                <div className="graph-role-list">
                  {knowledge.rolesFor(selected.path).map(role => (
                    <span key={role}><span style={{ background: roleColor(colors.get(role) ?? 210) }} />{role}</span>
                  ))}
                </div>
                <div className="graph-inspector-actions">
                  <button type="button" className="button sm" onClick={() => void openNote(selected.path, { paneId })}>
                    Open note <ArrowUpRight size={14} />
                  </button>
                  <IconButton label="Center selected note" onClick={() => focusRef.current?.(selected.path, true)}><Crosshair size={16} /></IconButton>
                </div>
                {related.length ? <ul className="graph-note-list" aria-label="Linked notes">{related.map(note => (
                  <li key={note.path}><button type="button" onClick={() => select(note.path)}>
                    <strong>{note.path === 'role.md' ? 'Team role map' : note.title}</strong><small>{note.path}</small>
                  </button></li>
                ))}</ul> : <p>This note has no links to other notes.</p>}
              </>
            ) : <p>Select a node or use search to inspect its connections.</p>}
          </aside>
        )}
      </div>
    </div>
  );
}
