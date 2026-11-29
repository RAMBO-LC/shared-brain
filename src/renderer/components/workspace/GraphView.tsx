import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowUpRight, Crosshair, Maximize2, Minus, Network, PanelRight, Plus, RotateCcw, Search, SlidersHorizontal, X } from 'lucide-react';
import { graphColors, graphIndex, graphNeighborhood, labelColor, profileRole, roleColor, seedGraph, type GraphLayout } from '../../lib/graph';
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
  group: string;
  anchor: Point;
  links: number;
  hub: boolean;
}

interface SimEdge {
  from: number;
  to: number;
  reverse: boolean;
}

type LabelMode = 'adaptive' | 'all' | 'focus';
const MIN_SCALE = 0.1;
const MAX_SCALE = 4.5;
const defaultAppearance = {
  labels: 'adaptive' as LabelMode, spacing: 100, repulsion: 110, attraction: 65,
  isolate: false, arrows: false, links: 60,
};

interface Point {
  x: number;
  y: number;
}

interface View extends Point {
  scale: number;
}

const MAX_NODES = 500;

function tick(
  nodes: SimNode[], edges: SimEdge[], alpha: number, pinned: SimNode | null,
  appearance: typeof defaultAppearance, layout: GraphLayout,
): void {
  for (const [index, first] of nodes.entries()) {
    for (let other = index + 1; other < nodes.length; other += 1) {
      const second = nodes[other]!;
      const dx = first.x - second.x || 0.01;
      const dy = first.y - second.y || 0.01;
      const distanceSquared = dx * dx + dy * dy;
      if (distanceSquared > 160_000) continue;
      const distance = Math.sqrt(distanceSquared);
      const spacing = first.radius + second.radius + 9;
      const force = (5200 / Math.max(100, distanceSquared) * appearance.repulsion / 100 + Math.max(0, spacing - distance) * 0.14) * alpha / distance;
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
    const local = first.group === second.group;
    const anchorGap = Math.hypot(first.anchor.x - second.anchor.x, first.anchor.y - second.anchor.y);
    const rest = local ? appearance.spacing : Math.max(appearance.spacing, anchorGap * 0.9);
    const strength = (local ? 0.036 : 0.012) * appearance.attraction / 65;
    const force = (distance - rest) * strength * alpha / distance;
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
    const pull = (layout === 'roles' ? (node.hub ? 0.1 : 0.024) : 0.012) * alpha;
    node.vx = Math.max(-14, Math.min(14, (node.vx + (node.anchor.x - node.x) * pull) * 0.79));
    node.vy = Math.max(-14, Math.min(14, (node.vy + (node.anchor.y - node.y) * pull) * 0.79));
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
  const zoomRef = useRef<((factor: number) => void) | null>(null);
  const appearanceRef = useRef<((settings: typeof defaultAppearance) => void) | null>(null);
  const [zoom, setZoom] = useState(100);
  const [layout, setLayout] = useState<GraphLayout>('roles');
  const [appearance, setAppearance] = useState(defaultAppearance);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [hideUnlinked, setHideUnlinked] = useState(false);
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
      (!filter || knowledge.rolesFor(node.path).includes(filter)) &&
      (!hideUnlinked || !!knowledge.neighbors.get(node.path)?.size));
  }, [allNodes, depth, filter, hideUnlinked, knowledge, scopeCenter]);
  const capped = useMemo(() => available.length > MAX_NODES ? [...available]
    .sort((a, b) => b.linkCount - a.linkCount || a.path.localeCompare(b.path)).slice(0, MAX_NODES)
    : available, [available]);
  const extra = activePath && !capped.some(node => node.path === activePath)
    ? available.find(node => node.path === activePath)
    : undefined;

  const { nodes: initialNodes, edges } = useMemo(() => {
    const layoutNodes = extra ? [...capped.slice(0, MAX_NODES - 1), extra] : capped;
    const index = new Map<string, number>();
    const seeds = seedGraph(layoutNodes.map(node => ({ path: node.path, roles: knowledge.rolesFor(node.path) })), knowledge.neighbors, layout);
    const simNodes: SimNode[] = layoutNodes.map((node, order) => {
      index.set(node.path, order);
      return {
        ...seeds.get(node.path)!,
        path: node.path,
        title: node.path === 'role.md' ? 'Team role map' : node.title.replace(/-/g, ' '),
        vx: 0,
        vy: 0,
        radius: 6 + Math.min(5, Math.sqrt(node.linkCount) * 1.25),
        titleWords: node.contextWords,
        links: node.linkCount,
        hub: node.path === 'role.md' || !!profileRole(node.path),
        hues: knowledge.rolesFor(node.path).flatMap(role => {
          const hue = colors.get(role);
          return hue === undefined ? [] : [hue];
        }),
      };
    });

    const simEdges: SimEdge[] = [];
    const seenEdges = new Map<string, SimEdge>();
    for (const edge of allEdges) {
      if (!edge.to) continue;
      const from = index.get(edge.from);
      const to = index.get(edge.to);
      if (from === undefined || to === undefined || from === to) continue;
      const key = from < to ? `${from}:${to}` : `${to}:${from}`;
      const existing = seenEdges.get(key);
      if (existing) {
        if (existing.from !== from) existing.reverse = true;
        continue;
      }
      const connection = { from, to, reverse: false };
      seenEdges.set(key, connection);
      simEdges.push(connection);
    }

    return { nodes: simNodes, edges: simEdges };
  }, [allEdges, capped, colors, extra, knowledge, layout]);

  const shownCount = initialNodes.length;

  useEffect(() => {
    const canvas = canvasRef.current;
    const element = stageRef.current;
    if (!canvas || !element || shownCount === 0) return;
    const stage = element;
    const drawingContext = canvas.getContext('2d');
    if (!drawingContext) return;
    const context = drawingContext;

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
    let styleSettings = defaultAppearance;
    let alpha = reducedMotion ? 0 : 0.7;
    let announcedZoom = 0;
    let hoveredPath: string | null = null;
    let gesture: { pointer: number; start: Point; pan: Point; offset: Point; node: SimNode | null; moved: boolean } | null = null;

    function palette() {
      const root = document.documentElement;
      const style = getComputedStyle(root);
      return {
        dark: root.dataset.theme === 'dark',
        accent: style.getPropertyValue('--accent').trim(),
        neutral: style.getPropertyValue('--text-faint').trim(),
        surface: style.getPropertyValue('--graph-paper').trim(),
        team: style.getPropertyValue('--color-cyan').trim(),
        font: style.getPropertyValue('--font-ui').trim() || 'sans-serif',
      };
    }
    let theme = palette();
    if (reducedMotion) {
      for (let step = 0; step < 18; step += 1) tick(nodes, edges, 0.65, null, styleSettings, layout);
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
        MIN_SCALE,
        Math.min(1.9, Math.min((width - 126) / spanX, (height - 126) / spanY)),
      );
      const centerX = (minX + maxX) / 2;
      const centerY = (minY + maxY) / 2;
      targetView = { scale, x: width / 2 - centerX * scale, y: height / 2 - centerY * scale };
      if (immediate || reducedMotion) Object.assign(view, targetView);
    };

    const draw = (): void => {
      context.setTransform(dpr, 0, 0, dpr, 0, 0);
      context.clearRect(0, 0, width, height);
      context.save();
      context.translate(view.x, view.y);
      context.scale(view.scale, view.scale);
      const focused = hoveredPath ?? selectionRef.current;
      const connected = new Set<string>();
      if (focused) for (const edge of edges) {
        const first = nodes[edge.from]!;
        const second = nodes[edge.to]!;
        if (first.path === focused) connected.add(second.path);
        if (second.path === focused) connected.add(first.path);
      }
      const radiusFor = (node: SimNode) =>
        Math.max((node.hub ? 5.5 : 3.2) / view.scale, Math.min(12 / view.scale, node.radius));

      function drawLink(edge: SimEdge, emphasis: boolean) {
        const first = nodes[edge.from]!;
        const second = nodes[edge.to]!;
        const local = first.group === second.group;
        const incident = first.path === focused || second.path === focused;
        if (incident !== emphasis || (styleSettings.isolate && focused && !incident)) return;
        const dx = second.x - first.x;
        const dy = second.y - first.y;
        const distance = Math.hypot(dx, dy);
        if (distance <= radiusFor(first) + radiusFor(second)) return;
        const ux = dx / distance;
        const uy = dy / distance;
        const start = { x: first.x + ux * radiusFor(first), y: first.y + uy * radiusFor(first) };
        const end = { x: second.x - ux * radiusFor(second), y: second.y - uy * radiusFor(second) };
        context.beginPath();
        context.moveTo(start.x, start.y);
        context.lineTo(end.x, end.y);
        context.lineWidth = (incident ? 1.35 : 0.85) / view.scale;
        context.strokeStyle = incident ? theme.accent : theme.neutral;
        context.globalAlpha = incident ? (hoveredPath ? 0.9 : 0.66)
          : (local ? 0.64 : 0.39) * styleSettings.links / 100 * (focused ? 0.66 : 1);
        context.stroke();
        if (styleSettings.arrows && (incident || view.scale > 0.65)) {
          const arrow = 6 / view.scale;
          function head(point: Point, sign: number) {
            context.moveTo(point.x - sign * ux * arrow + uy * arrow * 0.52, point.y - sign * uy * arrow - ux * arrow * 0.52);
            context.lineTo(point.x, point.y);
            context.lineTo(point.x - sign * ux * arrow - uy * arrow * 0.52, point.y - sign * uy * arrow + ux * arrow * 0.52);
          }
          context.beginPath();
          head(end, 1);
          if (edge.reverse) head(start, -1);
          context.stroke();
        }
      }
      for (const edge of edges) drawLink(edge, false);
      if (focused) for (const edge of edges) drawLink(edge, true);
      context.globalAlpha = 1;

      for (const node of nodes) {
        const radius = radiusFor(node);
        context.globalAlpha = hoveredPath && node.path !== focused && !connected.has(node.path) ? 0.55 : 1;
        context.beginPath();
        context.arc(node.x, node.y, radius, 0, Math.PI * 2);
        const hue = node.hues[0];
        context.fillStyle = node.path === 'role.md' ? theme.team
          : hue !== undefined && node.hues.length === 1 ? roleColor(hue) : theme.neutral;
        context.fill();
        context.lineWidth = 1.1 / view.scale;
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

      context.globalAlpha = 1;
      const fontSize = 13 / view.scale;
      context.font = `${fontSize}px ${theme.font}`;
      context.textAlign = 'center';
      context.textBaseline = 'bottom';
      const labelBounds: Array<{ x: number; y: number; width: number }> = [];
      const score = (node: SimNode) => node.path === focused ? 1000 : node.path === 'role.md' ? 300
        : node.hub ? 200 : connected.has(node.path) ? 100 : node.links;
      const labelNodes = nodes.filter(node =>
        node.path === focused || styleSettings.labels !== 'focus' && (node.hub ||
          styleSettings.labels === 'all' || (hoveredPath && connected.has(node.path)) ||
          (view.scale > (nodes.length > 16 ? 1.35 : 1.02) && node.links > 0)))
        .sort((a, b) => score(b) - score(a) || a.path.localeCompare(b.path));
      for (const node of labelNodes) {
        const label = node.title.length > 35 ? `${node.title.slice(0, 34)}…` : node.title;
        const length = context.measureText(label).width;
        const distance = radiusFor(node) + (node.path === focused ? 8 : 6) / view.scale;
        const positions = [node.y - distance];
        if (node.hub) positions.push(node.y + distance + fontSize);
        if (node.x * view.scale + view.x + length * view.scale / 2 < 0 ||
            node.x * view.scale + view.x - length * view.scale / 2 > width) continue;
        const y = positions.find(position => {
          const screenY = position * view.scale + view.y;
          return screenY >= fontSize * view.scale && screenY <= height &&
            !labelBounds.some(box => Math.abs(box.x - node.x) < (box.width + length) / 2 + 6 / view.scale &&
              Math.abs(box.y - position) < fontSize + 4 / view.scale);
        });
        if (y === undefined) continue;
        labelBounds.push({ x: node.x, y, width: length });
        context.strokeStyle = theme.surface;
        context.lineWidth = 3 / view.scale;
        context.lineJoin = 'round';
        context.strokeText(label, node.x, y);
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
          tick(nodes, edges, alpha, gesture?.moved ? gesture.node : null, styleSettings, layout);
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
      const value = Math.round(view.scale * 100);
      if (value !== announcedZoom) {
        announcedZoom = value;
        setZoom(value);
      }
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
          if (reducedMotion) tick(nodes, edges, 0.18, gesture.node, styleSettings, layout);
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

    const changeScale = (factor: number, point: Point) => {
      const scale = Math.max(MIN_SCALE, Math.min(MAX_SCALE, targetView.scale * factor));
      const ratio = scale / targetView.scale;
      targetView = {
        scale,
        x: point.x - (point.x - targetView.x) * ratio,
        y: point.y - (point.y - targetView.y) * ratio,
      };
      schedule();
    };
    zoomRef.current = factor => changeScale(factor, { x: width / 2, y: height / 2 });
    appearanceRef.current = settings => {
      const movement = settings.spacing !== styleSettings.spacing || settings.repulsion !== styleSettings.repulsion ||
        settings.attraction !== styleSettings.attraction;
      styleSettings = settings;
      if (movement) {
        if (reducedMotion) {
          for (let step = 0; step < 14; step += 1) tick(nodes, edges, 0.62, null, styleSettings, layout);
        } else {
          alpha = Math.max(alpha, 0.65);
        }
      }
      schedule();
    };
    const onWheel = (event: WheelEvent): void => {
      event.preventDefault();
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? height : 1;
      changeScale(Math.exp(-event.deltaY * unit * 0.0015), position(event));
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
      zoomRef.current = null;
      appearanceRef.current = null;
    };
  }, [initialNodes, edges, shownCount, paneId, setGraphScope, layout]);

  useEffect(() => { appearanceRef.current?.(appearance); }, [appearance, initialNodes]);

  const lastLocate = useRef(0);
  useEffect(() => {
    const shouldPan = locate !== lastLocate.current;
    lastLocate.current = locate;
    focusRef.current?.(activePath, shouldPan);
  }, [activePath, initialNodes, locate]);

  const searchTerm = query.trim().toLocaleLowerCase();
  const matches = useMemo(() => searchTerm ? allNodes.filter(node =>
    node.title.toLocaleLowerCase().includes(searchTerm) || node.path.toLocaleLowerCase().includes(searchTerm)).slice(0, 30) : [],
  [allNodes, searchTerm]);
  const related = useMemo(() => activePath ? [...(knowledge.neighbors.get(activePath) ?? [])]
    .map(path => byPath.get(path)).filter(node => node !== undefined)
    .sort((a, b) => a.title.localeCompare(b.title)) : [], [activePath, byPath, knowledge]);
  function select(path: string) {
    if (filter && !knowledge.rolesFor(path).includes(filter)) setFilter('');
    if (hideUnlinked && !knowledge.neighbors.get(path)?.size) setHideUnlinked(false);
    setGraphScope(paneId, path, depth);
    setInspector(true);
    setQuery('');
    setLocate(value => value + 1);
  }

  return (
    <div className="graph-tab" role="tabpanel" aria-label="Graph view" hidden={!visible}>
      <header className="graph-heading">
        <span className="graph-heading-icon" aria-hidden="true"><Network size={22} /></span>
        <div>
          <h2>Knowledge graph</h2>
          <p className="graph-count">
            {shownCount}{available.length > shownCount ? ` of ${available.length}` : ''} notes
            <span aria-hidden="true"> / </span>{edges.length} {edges.length === 1 ? 'connection' : 'connections'}
          </p>
        </div>
        <div className="graph-heading-actions">
          <button type="button" className="button ghost graph-appearance-button" aria-label="Graph view options" aria-expanded={settingsOpen}
            onClick={() => setSettingsOpen(value => !value)}><SlidersHorizontal size={16} /> <span>View options</span></button>
          <IconButton label="Toggle graph inspector" aria-pressed={inspector} active={inspector}
            onClick={() => setInspector(value => !value)}><PanelRight size={17} /></IconButton>
        </div>
      </header>
      <div className="graph-toolbar" role="group" aria-label="Graph controls">
        <form className="graph-search" role="search" onSubmit={event => {
          event.preventDefault();
          if (matches[0]) select(matches[0].path);
        }}>
          <Search size={16} aria-hidden="true" />
          <input type="search" aria-label="Find a note in the graph" placeholder="Find a note…" value={query}
            onChange={event => { setQuery(event.target.value); setInspector(true); }} />
        </form>
        <label className="graph-select">
          <span>Layout</span>
          <select aria-label="Graph layout" className="graph-control" value={layout}
            onChange={event => setLayout(event.target.value as GraphLayout)}>
            <option value="roles">Role clusters</option><option value="links">Link network</option>
          </select>
        </label>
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
      </div>
      {settingsOpen && (
        <section className="graph-display-settings" aria-label="Graph view options">
          <div className="graph-setting-fields">
            <label>Labels
              <select aria-label="Graph labels" className="graph-control" value={appearance.labels}
                onChange={event => setAppearance(current => ({ ...current, labels: event.target.value as LabelMode }))}>
                <option value="adaptive">Adaptive</option><option value="all">All notes</option><option value="focus">Focused only</option>
              </select>
            </label>
            {([
              ['spacing', 'Link length', 55, 190],
              ['repulsion', 'Repulsion', 35, 240],
              ['attraction', 'Link strength', 25, 125],
              ['links', 'Link visibility', 5, 100],
            ] as const).map(([key, title, min, max]) => (
              <label key={key}><span>{title} <output>{appearance[key]}</output></span>
                <input type="range" aria-label={title} min={min} max={max} value={appearance[key]}
                  onChange={event => setAppearance(current => ({ ...current, [key]: Number(event.target.value) }))} />
              </label>
            ))}
          </div>
          <div className="graph-setting-actions">
            <label><input type="checkbox" checked={hideUnlinked} onChange={event => setHideUnlinked(event.target.checked)} /> Hide unlinked notes</label>
            <label><input type="checkbox" checked={appearance.arrows}
              onChange={event => setAppearance(current => ({ ...current, arrows: event.target.checked }))} /> Link arrows</label>
            <label><input type="checkbox" checked={appearance.isolate}
              onChange={event => setAppearance(current => ({ ...current, isolate: event.target.checked }))} /> Focused links only</label>
            <button type="button" className="button ghost sm" onClick={() => {
              setAppearance(defaultAppearance);
              setHideUnlinked(false);
            }}><RotateCcw size={14} /> Reset view options</button>
          </div>
        </section>
      )}
      <div className="graph-workbench">
        <div className="graph-stage" ref={stageRef}>
          {shownCount ? (
            <>
              <canvas ref={canvasRef} className="graph-canvas" aria-label="Force-directed link graph" role="img" tabIndex={0}
                onKeyDown={event => {
                  if (event.metaKey || event.ctrlKey || event.altKey) return;
                  if (!['+', '=', '-', '0'].includes(event.key)) return;
                  event.preventDefault();
                  if (event.key === '0') fitRef.current?.();
                  else zoomRef.current?.(event.key === '-' ? 1 / 1.25 : 1.25);
                }} />
              <div className="graph-caption">
                <div className="graph-caption-roles" aria-label="Role colors">
                  {roles.slice(0, 6).map(role => (
                    <button type="button" key={role} aria-pressed={filter === role}
                      onClick={() => { setFilter(current => current === role ? '' : role); if (depth) setGraphScope(paneId, activePath, 0); }}>
                      <i style={{ background: roleColor(colors.get(role) ?? 210) }} />{role.replace(/-/g, ' ')}
                    </button>
                  ))}
                </div>
              </div>
              <div className="graph-camera" role="group" aria-label="Graph zoom controls">
                <IconButton label="Zoom graph out" disabled={zoom <= MIN_SCALE * 100} onClick={() => zoomRef.current?.(1 / 1.25)}>
                  <Minus size={17} />
                </IconButton>
                <output aria-label="Graph zoom" aria-live="off">{zoom}%</output>
                <IconButton label="Zoom graph in" disabled={zoom >= MAX_SCALE * 100} onClick={() => zoomRef.current?.(1.25)}>
                  <Plus size={17} />
                </IconButton>
                <span className="graph-camera-divider" />
                <IconButton label="Fit graph to view" onClick={() => fitRef.current?.()}><Maximize2 size={16} /></IconButton>
              </div>
            </>
          ) : <div className="graph-empty">
            <p>No notes match this graph view.</p>
            {(filter || hideUnlinked || depth) ? <button type="button" className="button sm" onClick={() => {
              setFilter(''); setHideUnlinked(false); setGraphScope(paneId, activePath, 0);
            }}>Clear graph filters</button> : null}
          </div>}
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
