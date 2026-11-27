import type { Node } from "@xyflow/react";
import { AvoidLib, type Avoid } from "libavoid-js";
import { useEffect, useMemo, useState } from "react";
import type { Flow } from "../../src/core/flow.ts";
import { LABEL_BOX_H, LABEL_H, labelWidth, NOTE_H } from "../../src/core/layout.ts";
import { routeEdges, type Rect, type Route } from "./routes.ts";

let loading: Promise<Avoid> | undefined;
function avoid(): Promise<Avoid> {
  loading ??= AvoidLib.load().then(() => AvoidLib.getInstance());
  return loading;
}

/**
 * Routes for every edge, keyed by edge id, recomputed from where the screens
 * are now (so a dragged screen re-routes once it is dropped). Undefined until
 * the router has loaded; edges fall back to their step paths meanwhile.
 */
export function useRoutes(flow: Flow | undefined, nodes: Node[], edgeIds: string[] | undefined): Record<string, Route> | undefined {
  const [A, setA] = useState<Avoid>();
  useEffect(() => {
    let live = true;
    avoid().then(
      (a) => live && setA(a),
      (err) => console.warn("design-flow: edge router unavailable, using step paths", err),
    );
    return () => void (live = false);
  }, []);

  // Only settled screen positions matter: ignore the in-between positions of a drag.
  const key = nodes
    .filter((n) => n.type === "screen" && !n.dragging)
    .map((n) => `${n.id}:${Math.round(n.position.x)},${Math.round(n.position.y)},${n.width},${n.height}`)
    .join("|");
  const dragging = nodes.some((n) => n.dragging);
  const [last, setLast] = useState<Record<string, Route>>();
  const routes = useMemo(() => {
    if (!A || !flow || !edgeIds || dragging) return undefined;
    const slots: Record<string, Rect> = {};
    const pinY: Record<string, number> = {};
    for (const n of nodes) {
      if (n.type !== "screen" || n.width == null || n.height == null) continue;
      slots[n.id] = { x: n.position.x, y: n.position.y - LABEL_H, w: n.width, h: n.height + LABEL_H + NOTE_H };
      pinY[n.id] = n.position.y + n.height / 2;
    }
    return routeEdges(
      A,
      slots,
      pinY,
      flow.edges.map((e, i) => ({ id: edgeIds[i], from: e.from, to: e.to, label: e.label ? { w: labelWidth(e.label), h: LABEL_BOX_H } : undefined })),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [A, flow, edgeIds, key, dragging]);
  useEffect(() => {
    if (routes) setLast(routes);
  }, [routes]);
  // While dragging, hide routes (step paths follow the frame) rather than show stale ones.
  return dragging ? undefined : (routes ?? last);
}
