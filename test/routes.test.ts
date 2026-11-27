import { readFileSync } from "node:fs";
import { AvoidLib } from "libavoid-js";
import { beforeAll, describe, expect, it } from "vitest";
import { parseFlow, type Flow } from "../src/core/flow.ts";
import { LABEL_BOX_H, LABEL_H, labelWidth, layoutFlow, NOTE_H } from "../src/core/layout.ts";
import { routeEdges, type Rect, type Route } from "../web/src/routes.ts";

for (const name of ["agent-journey", "demo-web"]) describe(name, () => {
const flow = parseFlow(readFileSync(new URL(`./fixtures/${name}.yaml`, import.meta.url), "utf8"), "t").flow as Flow;
const LABEL = (s: string) => ({ w: labelWidth(s), h: LABEL_BOX_H });

let routes: Record<string, Route>;
let slots: Record<string, Rect>;
const ids = flow.edges.map((e, i) => `${e.from}->${e.to}#${i}`);
const ends = Object.fromEntries(flow.edges.map((e, i) => [ids[i], e]));

beforeAll(async () => {
  await AvoidLib.load();
  const layout = await layoutFlow(flow);
  slots = Object.fromEntries(Object.entries(layout.screens).map(([id, b]) => [id, { x: b.x, y: b.y - LABEL_H, w: b.w, h: b.h + LABEL_H + NOTE_H }]));
  const pinY = Object.fromEntries(Object.entries(layout.screens).map(([id, b]) => [id, b.y + b.h / 2]));
  routes = routeEdges(
    AvoidLib.getInstance(),
    slots,
    pinY,
    flow.edges.map((e, i) => ({ id: ids[i], from: e.from, to: e.to, label: e.label ? LABEL(e.label) : undefined })),
  );
});

const segs = (r: Route) => r.points.slice(1).map((q, i) => [r.points[i], q] as const);
const inside = (r: Rect, x: number, y: number) => x > r.x + 1 && x < r.x + r.w - 1 && y > r.y + 1 && y < r.y + r.h - 1;
const hit = (a: Rect, b: Rect) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

describe("routeEdges", () => {
  it("routes every edge orthogonally", () => {
    for (const id of ids) {
      expect(routes[id].points.length).toBeGreaterThanOrEqual(2);
      for (const [p, q] of segs(routes[id])) expect(Math.abs(p.x - q.x) < 0.5 || Math.abs(p.y - q.y) < 0.5).toBe(true);
    }
  });

  it("only lets lines share a stretch when they bundle from or into the same screen", () => {
    const all = ids.flatMap((id) => segs(routes[id]).map((s) => ({ id, s })));
    const bad: string[] = [];
    for (let a = 0; a < all.length; a++)
      for (let b = a + 1; b < all.length; b++) {
        if (all[a].id === all[b].id) continue;
        const ea = ends[all[a].id];
        const eb = ends[all[b].id];
        if (ea.from === eb.from || ea.to === eb.to) continue;
        const [p1, p2] = all[a].s;
        const [q1, q2] = all[b].s;
        const vert = Math.abs(p1.x - p2.x) < 0.5 && Math.abs(q1.x - q2.x) < 0.5 && Math.abs(p1.x - q1.x) < 2;
        const horz = Math.abs(p1.y - p2.y) < 0.5 && Math.abs(q1.y - q2.y) < 0.5 && Math.abs(p1.y - q1.y) < 2;
        const k = vert ? "y" : horz ? "x" : undefined;
        if (!k) continue;
        const lo = Math.max(Math.min(p1[k], p2[k]), Math.min(q1[k], q2[k]));
        const hi = Math.min(Math.max(p1[k], p2[k]), Math.max(q1[k], q2[k]));
        if (hi - lo > 4) bad.push(`${all[a].id} / ${all[b].id}`);
      }
    expect(bad).toEqual([]);
  });

  it("never crosses a screen", () => {
    const bad: string[] = [];
    for (const id of ids)
      for (const [p, q] of segs(routes[id]))
        for (const [sid, r] of Object.entries(slots))
          for (let t = 0.05; t < 1; t += 0.05) if (inside(r, p.x + (q.x - p.x) * t, p.y + (q.y - p.y) * t)) bad.push(`${id} through ${sid}`);
    expect([...new Set(bad)]).toEqual([]);
  });

  it("puts each label on its own line, clear of screens and other labels", () => {
    const boxes = flow.edges.flatMap((e, i) => {
      const at = routes[ids[i]].label;
      if (!e.label || !at) return [];
      const { w, h } = LABEL(e.label);
      return [{ id: ids[i], r: { x: at.x - w / 2, y: at.y - h / 2, w, h }, at }];
    });
    expect(boxes.length).toBe(flow.edges.filter((e) => e.label).length);
    for (const b of boxes) {
      for (const [sid, s] of Object.entries(slots)) expect(hit(b.r, s), `${b.id} on ${sid}`).toBe(false);
      for (const o of boxes) if (o !== b) expect(hit(b.r, o.r), `${b.id} on ${o.id}`).toBe(false);
      // On its line, or beside it: the label box touches the line.
      const grown = { x: b.r.x - 4, y: b.r.y - 4, w: b.r.w + 8, h: b.r.h + 8 };
      const onLine = segs(routes[b.id]).some(([p, q]) =>
        hit(grown, { x: Math.min(p.x, q.x), y: Math.min(p.y, q.y), w: Math.abs(p.x - q.x) + 0.5, h: Math.abs(p.y - q.y) + 0.5 }),
      );
      expect(onLine, `${b.id} off its line`).toBe(true);
    }
  });
});
});
