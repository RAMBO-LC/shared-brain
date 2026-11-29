import { useEffect, useMemo, useRef, useState } from 'react';
import { Maximize2, Network, X } from 'lucide-react';
import { activePathOf, useStore } from '../../store/useStore';
import { IconButton } from '../ui/IconButton';
import { Toggle } from '../ui/Toggle';
import { Modal } from '../ui/Modal';

interface SimNode {
  path: string;
  title: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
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

function isRoleProfile(path: string): boolean {
  return /^roles\/([^/]+)(?:\/\1)?\.md$/.test(path);
}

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

export function GraphView() {
  const open = useStore((state) => state.ui.graphOpen);
  const local = useStore((state) => state.ui.graphLocal);
  const allNodes = useStore((state) => state.links.nodes);
  const allEdges = useStore((state) => state.links.edges);
  const activePath = useStore((state) => activePathOf(state));
  const setGraphOpen = useStore((state) => state.setGraphOpen);
  const setGraphLocal = useStore((state) => state.setGraphLocal);
  const openNote = useStore((state) => state.openNote);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const fitRef = useRef<(() => void) | null>(null);
  const [hovered, setHovered] = useState<string | null>(null);

  const { nodes: initialNodes, edges } = useMemo(() => {
    let visible = allNodes;
    if (local && activePath) {
      const keep = new Set<string>([activePath]);
      for (const edge of allEdges) {
        if (edge.from === activePath && edge.to) keep.add(edge.to);
        if (edge.to === activePath) keep.add(edge.from);
      }
      visible = allNodes.filter((node) => keep.has(node.path));
    }

    if (visible.length > MAX_NODES) {
      visible = [...visible]
        .sort((a, b) => b.linkCount - a.linkCount || a.path.localeCompare(b.path))
        .slice(0, MAX_NODES);
    }

    const index = new Map<string, number>();
    const simNodes: SimNode[] = visible.map((node, order) => {
      index.set(node.path, order);
      const angle = (order * 2.399963) % (Math.PI * 2);
      const spread = 80 + Math.sqrt(order + 1) * 34;
      return {
        path: node.path,
        title: node.path === 'role.md' ? 'Team role map' : node.title,
        x: Math.cos(angle) * spread,
        y: Math.sin(angle) * spread,
        vx: 0,
        vy: 0,
        radius: 4 + Math.min(9, Math.sqrt(node.linkCount + 1) * 1.7),
      };
    });

    if (activePath) {
      const activeOrder = index.get(activePath);
      if (activeOrder !== undefined) {
        const node = simNodes[activeOrder];
        if (node) {
          node.x = 0;
          node.y = 0;
        }
      }
    }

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
  }, [allNodes, allEdges, local, activePath]);

  const shownCount = initialNodes.length;

  useEffect(() => {
    if (!open) return;
    const canvas = canvasRef.current;
    const stage = stageRef.current;
    if (!canvas || !stage || shownCount === 0) return;
    const context = canvas.getContext('2d');
    if (!context) return;

    // Copy the initial layout. Effect re-runs must never mutate React's memoized data.
    const nodes = initialNodes.map(node => ({ ...node }));
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let width = Math.max(1, stage.clientWidth);
    let height = Math.max(1, stage.clientHeight);
    const dpr = Math.min(2.5, window.devicePixelRatio || 1);
    const view: View = { x: width / 2, y: height / 2, scale: 1 };
    let targetView: View = { ...view };
    let frame = 0;
    let lastFrame = 0;
    let physicsTime = 0;
    let alpha = reducedMotion ? 0 : 0.88;
    let hoveredPath: string | null = null;
    setHovered(null);
    let gesture: { pointer: number; start: Point; pan: Point; offset: Point; node: SimNode | null; moved: boolean } | null = null;

    const style = getComputedStyle(document.documentElement);
    const accent = style.getPropertyValue('--accent').trim() || '#7a5cb8';
    const textNormal = style.getPropertyValue('--text-normal').trim() || '#26272e';
    const textFaint = style.getPropertyValue('--text-faint').trim() || '#92949d';
    const border = style.getPropertyValue('--background-modifier-border-strong').trim() || '#cfcec5';
    const background = style.getPropertyValue('--background-primary').trim() || '#ffffff';

    const teamColor = style.getPropertyValue('--color-cyan').trim() || '#3c8087';
    const roleColor = style.getPropertyValue('--color-purple').trim() || accent;
    const font = style.getPropertyValue('--font-ui').trim() || 'sans-serif';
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
      context.fillStyle = background;
      context.fillRect(0, 0, width, height);
      context.save();
      context.translate(view.x, view.y);
      context.scale(view.scale, view.scale);

      context.lineWidth = 1 / view.scale;
      context.strokeStyle = border;
      context.beginPath();
      for (const edge of edges) {
        const first = nodes[edge.from]!;
        const second = nodes[edge.to]!;
        context.moveTo(first.x, first.y);
        context.lineTo(second.x, second.y);
      }
      context.stroke();

      const focused = hoveredPath ?? activePath;
      if (focused) {
        context.strokeStyle = accent;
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

      for (const node of nodes) {
        const isActive = node.path === activePath;
        const isHovered = node.path === hoveredPath;
        context.beginPath();
        context.arc(node.x, node.y, node.radius, 0, Math.PI * 2);
        context.fillStyle = isActive || isHovered ? accent
          : node.path === 'role.md' ? teamColor : isRoleProfile(node.path) ? roleColor : textFaint;
        context.globalAlpha = isActive || isHovered ? 1 : 0.78;
        context.fill();
        context.globalAlpha = 1;
        context.lineWidth = 1.5 / view.scale;
        context.strokeStyle = background;
        context.stroke();
      }

      const showAllLabels = nodes.length <= 40 || view.scale > 1.15;
      const fontSize = 11 / view.scale;
      context.font = `${fontSize}px ${font}`;
      context.textAlign = 'center';
      context.textBaseline = 'bottom';
      for (const node of nodes) {
        if (!showAllLabels && node.path !== activePath && node.path !== hoveredPath && node.path !== 'role.md') continue;
        const label = node.title.length > 34 ? `${node.title.slice(0, 33)}…` : node.title;
        context.fillStyle =
          node.path === activePath || node.path === hoveredPath ? textNormal : textFaint;
        context.fillText(label, node.x, node.y - node.radius - 3 / view.scale);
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
        const limit = node.radius + 6 / view.scale;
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

    resize();
    fit(true);
    draw();
    schedule();
    fitRef.current = () => {
      fit();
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
        setHovered(hoveredPath);
        canvas.style.cursor = node ? 'pointer' : 'grab';
        schedule();
      }
    };

    const onPointerLeave = () => {
      if (gesture) return;
      hoveredPath = null;
      setHovered(null);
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
        setGraphOpen(false);
        void openNote(node.path);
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
      canvas.removeEventListener('pointerdown', onPointerDown);
      canvas.removeEventListener('pointermove', onPointerMove);
      canvas.removeEventListener('pointerup', finishGesture);
      canvas.removeEventListener('pointercancel', finishGesture);
      canvas.removeEventListener('lostpointercapture', finishGesture);
      canvas.removeEventListener('pointerleave', onPointerLeave);
      canvas.removeEventListener('wheel', onWheel);
      fitRef.current = null;
    };
  }, [open, initialNodes, edges, activePath, shownCount, setGraphOpen, openNote]);

  if (!open) return null;

  return (
    <Modal
      bare
      className="graph-dialog"
      overlayClassName="graph-overlay"
      onClose={() => setGraphOpen(false)}
      ariaLabel="Graph view"
      closeLabel="Close graph"
    >
      <div className="graph-toolbar">
        <Network size={16} />
        <h2>Graph</h2>
        <span className="graph-meta">
          {shownCount} {shownCount === 1 ? 'note' : 'notes'} · {edges.length}{' '}
          {edges.length === 1 ? 'link' : 'links'}
          {local ? ' · local' : ''}
          {hovered ? ` · ${hovered}` : ''}
        </span>
        <span className="faint" style={{ fontSize: 'var(--font-tiny)' }}>
          Local
        </span>
        <Toggle checked={local} label="Local graph" onChange={(next) => setGraphLocal(next)} />
        <IconButton label="Fit graph to view" onClick={() => fitRef.current?.()}>
          <Maximize2 size={15} />
        </IconButton>
        <IconButton label="Close graph" onClick={() => setGraphOpen(false)}>
          <X size={16} />
        </IconButton>
      </div>
      <div className="graph-stage" ref={stageRef}>
        {shownCount === 0 ? (
          <div className="graph-empty">
            No notes to plot yet. Create some notes and link them with [[wikilinks]].
          </div>
        ) : (
          <>
            <canvas
              ref={canvasRef}
              className="graph-canvas"
              aria-label="Force-directed link graph"
              role="img"
            />
            <div className="graph-hint">Drag a node to move it · drag the background to pan · scroll to zoom</div>
            <div className="graph-legend">
              <span>
                <span className="legend-dot" />
                Current note
              </span>
              <span><span className="legend-dot is-team" /> Team map</span>
              <span><span className="legend-dot is-role" /> Roles</span>
              <span>
                <span className="legend-dot is-muted" />
                Notes
              </span>
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}
