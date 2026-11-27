import type { Avoid } from "libavoid-js";

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}
export interface Point {
  x: number;
  y: number;
}
export interface RouteInput {
  id: string;
  from: string;
  to: string;
  /** Label size in canvas px; omit for an unlabelled edge. */
  label?: { w: number; h: number };
}
export interface Route {
  points: Point[];
  /** Centre of the label. */
  label?: Point;
}

/** Clearance the router keeps between a line and a frame, and between parallel lines. */
const BUFFER = 14;
const NUDGE = 12;
/** Clearance kept around a placed label. */
const LABEL_PAD = 4;
/** Space between a line and a label placed beside it. */
const SIDE_GAP = 3;
const OUT = 1;
const IN = 2;
/** Distance of the outgoing and incoming pins from the frame's middle. */
const PIN_SPLIT = 10;

/**
 * Route every edge orthogonally around the screens, then place each label on
 * its own line where it covers no screen, no other label and as few other lines
 * as possible. `screens` are the full slots (title, frame, note); `pins` is the
 * y of the frame's middle, where lines attach on the left or right side.
 */
export function routeEdges(
  A: Avoid,
  screens: Record<string, Rect>,
  pinY: Record<string, number>,
  edges: RouteInput[],
  obstacles: Rect[] = [],
): Record<string, Route> {
  const router = new A.Router(A.RouterFlag.OrthogonalRouting);
  try {
    router.setRoutingParameter(A.RoutingParameter.shapeBufferDistance, BUFFER);
    router.setRoutingParameter(A.RoutingParameter.idealNudgingDistance, NUDGE);
    router.setRoutingParameter(A.RoutingParameter.segmentPenalty, 50);
    router.setRoutingParameter(A.RoutingParameter.crossingPenalty, 200);
    router.setRoutingOption(A.RoutingOption.nudgeOrthogonalSegmentsConnectedToShapes, true);
    // Lines from one pin (or into one pin) share a trunk and split near their other end: a bundle,
    // instead of one parallel track per line.
    router.setRoutingOption(A.RoutingOption.nudgeSharedPathsWithCommonEndPoint, false);
    router.setRoutingOption(A.RoutingOption.nudgeOrthogonalTouchingColinearSegments, true);

    const shapes = new Map<string, ReturnType<typeof router.addShape>>();
    for (const [id, r] of Object.entries(screens)) {
      const shape = router.addShape({ x: r.x, y: r.y, width: r.w, height: r.h });
      const fy = ((pinY[id] ?? r.y + r.h / 2) - r.y) / r.h;
      // Lines leave a frame a little above its middle and arrive a little below, so outgoing and
      // incoming lines form two separate bundles. Many lines share one pin: pins must not be
      // exclusive or the extra lines are dropped.
      const dy = PIN_SPLIT / r.h;
      for (const [cls, y] of [[OUT, fy - dy], [IN, fy + dy]] as const) {
        shape.addPin({ classId: cls, x: 1, y, directions: A.ConnDirFlag.ConnDirRight }).setExclusive(false);
        shape.addPin({ classId: cls, x: 0, y, directions: A.ConnDirFlag.ConnDirLeft }).setExclusive(false);
      }
      shapes.set(id, shape);
    }
    const conns = edges.map((e) => {
      const a = shapes.get(e.from);
      const b = shapes.get(e.to);
      return a && b && e.from !== e.to ? router.addConnector({ shape: a, pin: OUT }, { shape: b, pin: IN }) : undefined;
    });
    router.processTransaction();

    const routes: Record<string, Route> = {};
    edges.forEach((e, i) => {
      const pts = conns[i]?.displayRoute().map((p) => ({ x: p.x, y: p.y })) ?? [];
      routes[e.id] = { points: simplify(pts) };
    });
    placeLabels(routes, edges, [...Object.values(screens), ...obstacles]);
    return routes;
  } finally {
    router.delete();
  }
}

/** Drop repeated and collinear points. */
function simplify(pts: Point[]): Point[] {
  const out: Point[] = [];
  for (const p of pts) {
    const q = out.at(-1);
    if (q && Math.abs(q.x - p.x) < 0.5 && Math.abs(q.y - p.y) < 0.5) continue;
    const o = out.at(-2);
    if (o && q && ((Math.abs(o.x - q.x) < 0.5 && Math.abs(q.x - p.x) < 0.5) || (Math.abs(o.y - q.y) < 0.5 && Math.abs(q.y - p.y) < 0.5)))
      out[out.length - 1] = p;
    else out.push(p);
  }
  return out;
}

const hits = (a: Rect, b: Rect) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

function segmentHits(r: Rect, p: Point, q: Point): boolean {
  const lo = { x: Math.min(p.x, q.x), y: Math.min(p.y, q.y) };
  return hits(r, { x: lo.x - 0.5, y: lo.y - 0.5, w: Math.abs(p.x - q.x) + 1, h: Math.abs(p.y - q.y) + 1 });
}

/**
 * Label centres to try along a route, best first: centred on the line (middle of
 * the longest segments first), then beside a vertical segment, touching the line.
 */
function candidates(points: Point[], w: number, h: number): Point[] {
  const segs = points.slice(1).map((q, i) => ({ p: points[i], q, len: Math.hypot(q.x - points[i].x, q.y - points[i].y) }));
  // Long segments first: a label reads best on the straightest stretch of its line.
  const order = [...segs].sort((a, b) => b.len - a.len);
  const ts = [0.5, 0.35, 0.65, 0.2, 0.8, 0.1, 0.9];
  const at = (s: (typeof segs)[number], t: number) => ({ x: s.p.x + (s.q.x - s.p.x) * t, y: s.p.y + (s.q.y - s.p.y) * t });
  const out: Point[] = [];
  for (const t of ts) for (const s of order) out.push(at(s, t));
  const side = w / 2 + SIDE_GAP;
  for (const t of ts)
    for (const s of order)
      if (Math.abs(s.p.x - s.q.x) < 0.5) {
        const c = at(s, t);
        out.push({ x: c.x + side, y: c.y }, { x: c.x - side, y: c.y });
      }
  // Last resort: above or below a horizontal segment, touching it.
  for (const t of ts)
    for (const s of order)
      if (Math.abs(s.p.y - s.q.y) < 0.5) {
        const c = at(s, t);
        out.push({ x: c.x, y: c.y - h / 2 - SIDE_GAP }, { x: c.x, y: c.y + h / 2 + SIDE_GAP });
      }
  return out;
}

function placeLabels(routes: Record<string, Route>, edges: RouteInput[], blocked: Rect[]) {
  const placed: Rect[] = [];
  const labelled = edges.filter((e) => e.label && routes[e.id].points.length >= 2);
  // Edges with less room choose first.
  const room = (e: RouteInput) => routes[e.id].points.reduce((s, p, i, a) => (i ? s + Math.abs(p.x - a[i - 1].x) + Math.abs(p.y - a[i - 1].y) : 0), 0);
  labelled.sort((a, b) => room(a) - room(b));
  for (const e of labelled) {
    const { w, h } = e.label!;
    let best: { at: Point; cost: number } | undefined;
    for (const at of candidates(routes[e.id].points, w, h)) {
      const r = { x: at.x - w / 2 - LABEL_PAD, y: at.y - h / 2 - LABEL_PAD, w: w + 2 * LABEL_PAD, h: h + 2 * LABEL_PAD };
      if (blocked.some((b) => hits(r, b)) || placed.some((b) => hits(r, b))) continue;
      let crossed = 0;
      for (const o of edges) {
        if (o.id === e.id) continue;
        const pts = routes[o.id]?.points ?? [];
        for (let k = 1; k < pts.length; k++) if (segmentHits(r, pts[k - 1], pts[k])) crossed++;
      }
      if (!best || crossed < best.cost) best = { at, cost: crossed };
      if (crossed === 0) break;
    }
    const pts = routes[e.id].points;
    const at = best?.at ?? candidates(pts, w, h)[0];
    routes[e.id].label = at;
    placed.push({ x: at.x - w / 2 - LABEL_PAD, y: at.y - h / 2 - LABEL_PAD, w: w + 2 * LABEL_PAD, h: h + 2 * LABEL_PAD });
  }
}

/** SVG path through orthogonal points with rounded corners. */
export function pathOf(points: Point[], radius = 6): string {
  if (points.length < 2) return "";
  let d = `M${points[0].x},${points[0].y}`;
  for (let i = 1; i < points.length - 1; i++) {
    const [p, c, n] = [points[i - 1], points[i], points[i + 1]];
    const r = Math.min(radius, Math.hypot(c.x - p.x, c.y - p.y) / 2, Math.hypot(n.x - c.x, n.y - c.y) / 2);
    const a = toward(c, p, r);
    const b = toward(c, n, r);
    d += ` L${a.x},${a.y} Q${c.x},${c.y} ${b.x},${b.y}`;
  }
  const last = points.at(-1)!;
  return `${d} L${last.x},${last.y}`;
}

function toward(from: Point, to: Point, dist: number): Point {
  const len = Math.hypot(to.x - from.x, to.y - from.y) || 1;
  return { x: from.x + ((to.x - from.x) / len) * dist, y: from.y + ((to.y - from.y) / len) * dist };
}
