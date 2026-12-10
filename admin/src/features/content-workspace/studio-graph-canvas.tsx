import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
} from "react";
import { Maximize2, Minus, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { pageRanges } from "./graph-layout";
import {
  computeGraphLayout,
  computeRadialLabelScales,
  edgePath,
  NODE_RADIUS,
  treeLabelAttrs,
  type GNode,
  type GraphVisualMode,
} from "./studio-graph-layout";

type ComputedGraphLayout = ReturnType<typeof computeGraphLayout>;

interface ViewBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

const INITIAL_BOX: ViewBox = { x: -200, y: -150, w: 800, h: 500 };

interface GraphSceneLayerProps {
  layout: ComputedGraphLayout;
  mode: GraphVisualMode;
  renderScale: number;
  selectedId: string;
  hoveredId: string;
  focusedId: string;
  onHoverNode: (id: string) => void;
  onLeaveNode: (id: string) => void;
  onFocusNode: (id: string) => void;
  onBlurNode: (id: string) => void;
  onClickNode: (node: GNode) => void;
  onKeySelectNode: (node: GNode) => void;
}

export const GraphSceneLayer = memo(function GraphSceneLayer({
  layout,
  mode,
  renderScale,
  selectedId,
  hoveredId,
  focusedId,
  onHoverNode,
  onLeaveNode,
  onFocusNode,
  onBlurNode,
  onClickNode,
  onKeySelectNode,
}: GraphSceneLayerProps) {
  const nodeRefs = useRef<Map<string, SVGGElement>>(new Map());

  const focusIds = useMemo(() => {
    const out = new Set<string>();
    const addAncestors = (start: GNode | null) => {
      let cur = start;
      while (cur) {
        out.add(cur.id);
        cur = cur.parent;
      }
    };
    const addBranch = (target: GNode | null) => {
      if (!target) return;
      addAncestors(target);
      const addSub = (cur: GNode) => {
        out.add(cur.id);
        for (const c of cur.children) addSub(c);
      };
      addSub(target);
    };
    const sel = layout.nodes.find((n) => n.id === selectedId) ?? null;
    const hov = layout.nodes.find((n) => n.id === hoveredId) ?? null;
    const foc = layout.nodes.find((n) => n.id === focusedId) ?? null;
    if (sel) addAncestors(sel);
    addBranch(hov);
    addBranch(foc);
    return out;
  }, [layout.nodes, selectedId, hoveredId, focusedId]);

  const edges = useMemo(
    () => layout.nodes.filter((n) => n.parent),
    [layout.nodes],
  );

  const hasFocus = focusIds.size > 0;
  const labelScales = useMemo(
    () => (mode === "radial" ? computeRadialLabelScales(renderScale) : null),
    [mode, renderScale],
  );

  const focusNodeAt = useCallback(
    (index: number) => {
      const count = layout.nodes.length;
      if (count === 0) return;
      const target = layout.nodes[((index % count) + count) % count];
      if (!target) return;
      nodeRefs.current.get(target.id)?.focus();
    },
    [layout.nodes],
  );

  return (
    <>
      {mode === "radial" && (
        <g className="lg-orbits" aria-hidden="true">
          <circle cx={0} cy={0} r={(layout.orbits[1] ?? 120) * 0.72} className="lg-orbit-glow" />
          {layout.orbits.slice(1).map((r, idx) => (
            <circle key={idx} cx={0} cy={0} r={r} className="lg-orbit-ring" />
          ))}
        </g>
      )}

      <g className={`lg-edges${hasFocus ? " dimmed" : ""}`}>
        {edges.map((n) => (
          <path
            key={`e-${n.id}`}
            d={edgePath(n, mode)}
            style={{ "--edge-color": n.color } as CSSProperties}
            className={`${focusIds.has(n.id) ? "hot " : ""}to-${n.kind}`}
          />
        ))}
      </g>

      <g className="lg-nodes">
        {layout.nodes.map((n, idx) => {
          const isSelected = n.id === selectedId;
          const isPath = focusIds.has(n.id);
          const isDim = hasFocus && !isPath;
          const isEmpty = n.kind === "point" && n.pages.length === 0;
          const cls = `lg-node lg-k-${n.kind}${isSelected ? " on" : ""}${isPath ? " path" : ""}${isDim ? " dim" : ""}${isEmpty ? " empty" : ""}`;
          const tip = [
            n.full,
            n.pages.length ? `第 ${pageRanges(n.pages)} 页` : n.kind === "point" ? "暂无页码标记" : "",
            n.brief,
          ]
            .filter(Boolean)
            .join("\n");

          const handleKeyDown = (e: KeyboardEvent<SVGGElement>) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              e.stopPropagation();
              onKeySelectNode(n);
            } else if (e.key === "ArrowRight" || e.key === "ArrowDown") {
              e.preventDefault();
              e.stopPropagation();
              focusNodeAt(idx + 1);
            } else if (e.key === "ArrowLeft" || e.key === "ArrowUp") {
              e.preventDefault();
              e.stopPropagation();
              focusNodeAt(idx - 1);
            } else if (e.key === "Home") {
              e.preventDefault();
              e.stopPropagation();
              focusNodeAt(0);
            } else if (e.key === "End") {
              e.preventDefault();
              e.stopPropagation();
              focusNodeAt(layout.nodes.length - 1);
            }
          };

          const hubScale = labelScales?.hub ?? 1;
          const internalScale = labelScales
            ? isSelected || isPath
              ? Math.max(
                  n.kind === "chapter" ? labelScales.chapter : labelScales.section,
                  labelScales.focus,
                )
              : n.kind === "chapter"
                ? labelScales.chapter
                : labelScales.section
            : 1;
          const leafScale = labelScales
            ? isSelected || isPath
              ? labelScales.focus
              : labelScales.leaf
            : 1;

          return (
            <g
              key={n.id}
              ref={(el) => {
                if (el) nodeRefs.current.set(n.id, el);
                else nodeRefs.current.delete(n.id);
              }}
              data-node-id={n.id}
              tabIndex={0}
              role="button"
              aria-label={n.full}
              aria-pressed={isSelected}
              className={cls}
              style={{ "--node-color": n.color } as CSSProperties}
              onPointerEnter={() => onHoverNode(n.id)}
              onPointerLeave={() => onLeaveNode(n.id)}
              onFocus={() => onFocusNode(n.id)}
              onBlur={() => onBlurNode(n.id)}
              onKeyDown={handleKeyDown}
              onClick={(e) => {
                e.stopPropagation();
                onClickNode(n);
              }}
            >
              <title>{tip}</title>
              {mode === "radial" ? (
                n.depth === 0 ? (
                  <g
                    transform={
                      hubScale !== 1
                        ? `translate(${n.x} ${n.y}) scale(${hubScale}) translate(${-n.x} ${-n.y})`
                        : undefined
                    }
                  >
                    <rect
                      className="lg-hub-aura"
                      x={n.x - n.pw / 2 - 6}
                      y={n.y - n.ph / 2 - 6}
                      width={n.pw + 12}
                      height={n.ph + 12}
                      rx={(n.ph + 12) / 2}
                    />
                    <rect
                      className="lg-focus-ring lg-hub-focus-ring"
                      aria-hidden="true"
                      x={n.x - n.pw / 2 - 4}
                      y={n.y - n.ph / 2 - 4}
                      width={n.pw + 8}
                      height={n.ph + 8}
                      rx={(n.ph + 8) / 2}
                    />
                    <rect
                      className="lg-hub-pill"
                      filter="url(#lg-pill-shadow)"
                      x={n.x - n.pw / 2}
                      y={n.y - n.ph / 2}
                      width={n.pw}
                      height={n.ph}
                      rx={n.ph / 2}
                    />
                    <text className="lg-hub-text" x={n.x} y={n.y} dy="0.35em" textAnchor="middle">
                      {n.shortLabel}
                    </text>
                  </g>
                ) : n.children.length > 0 ? (
                  <g
                    transform={
                      internalScale !== 1
                        ? `translate(${n.x} ${n.y}) scale(${internalScale}) translate(${-n.x} ${-n.y})`
                        : undefined
                    }
                  >
                    {isSelected && (
                      <rect
                        className="lg-pill-halo"
                        x={n.x - n.pw / 2 - 4}
                        y={n.y - n.ph / 2 - 4}
                        width={n.pw + 8}
                        height={n.ph + 8}
                        rx={(n.ph + 8) / 2}
                      />
                    )}
                    <rect
                      className="lg-focus-ring lg-card-focus-ring"
                      aria-hidden="true"
                      x={n.x - n.pw / 2 - 4}
                      y={n.y - n.ph / 2 - 4}
                      width={n.pw + 8}
                      height={n.ph + 8}
                      rx={(n.ph + 8) / 2}
                    />
                    <rect
                      className="lg-card-pill"
                      filter="url(#lg-pill-shadow)"
                      x={n.x - n.pw / 2}
                      y={n.y - n.ph / 2}
                      width={n.pw}
                      height={n.ph}
                      rx={n.ph / 2}
                    />
                    <circle
                      className="lg-pill-gem"
                      cx={n.x - n.pw / 2 + 13}
                      cy={n.y}
                      r={n.kind === "chapter" ? 4.8 : 4}
                    />
                    <text
                      className="lg-pill-text"
                      x={n.x - n.pw / 2 + 23}
                      y={n.y}
                      dy="0.35em"
                      textAnchor="start"
                    >
                      {n.shortLabel}
                    </text>
                  </g>
                ) : (
                  <g
                    transform={`translate(${n.x} ${n.y}) rotate(${n.rot})${leafScale !== 1 ? ` scale(${leafScale})` : ""}`}
                  >
                    {isSelected && <circle className="lg-halo" cx={0} cy={0} r={9.5} />}
                    <rect
                      className="lg-focus-ring lg-leaf-focus-ring"
                      aria-hidden="true"
                      x={(n.flip ? -7 - n.pw : 7) - 3}
                      y={-n.ph / 2 - 3}
                      width={n.pw + 6}
                      height={n.ph + 6}
                      rx={10}
                    />
                    <rect
                      className="lg-leaf-pill"
                      x={n.flip ? -7 - n.pw : 7}
                      y={-n.ph / 2}
                      width={n.pw}
                      height={n.ph}
                      rx={7}
                    />
                    <circle className="lg-dot" cx={0} cy={0} r={4.2} />
                    <text
                      className="lg-leaf-text"
                      x={n.flip ? -15 : 15}
                      y={0}
                      dy="0.35em"
                      textAnchor={n.flip ? "end" : "start"}
                    >
                      {n.shortLabel}
                    </text>
                  </g>
                )
              ) : (
                <>
                  {isSelected && <circle className="lg-halo" cx={n.x} cy={n.y} r={NODE_RADIUS[n.kind] + 7} />}
                  <circle
                    className="lg-focus-ring lg-tree-focus-ring"
                    aria-hidden="true"
                    cx={n.x}
                    cy={n.y}
                    r={NODE_RADIUS[n.kind] + 5}
                  />
                  <circle className="lg-dot" cx={n.x} cy={n.y} r={NODE_RADIUS[n.kind]} />
                  {(() => {
                    const attr = treeLabelAttrs(n);
                    const isBranch = n.depth > 0 && n.children.length > 0;
                    return (
                      <>
                        {isBranch && (
                          <rect
                            className="lg-tree-label-bg"
                            aria-hidden="true"
                            x={attr.x - n.pw + 5}
                            y={attr.y - n.ph + 5}
                            width={n.pw}
                            height={n.ph}
                            rx={5}
                          />
                        )}
                        <text className="lg-tree-label" x={attr.x} y={attr.y} textAnchor={attr.anchor}>
                          {n.label}
                        </text>
                      </>
                    );
                  })()}
                </>
              )}
            </g>
          );
        })}
      </g>
    </>
  );
});

export function StudioGraphCanvas({
  root,
  mode,
  selectedId,
  onSelect,
  topRightAction,
}: {
  root: GNode | null;
  mode: GraphVisualMode;
  selectedId: string;
  onSelect: (node: GNode) => void;
  topRightAction?: ReactNode;
}) {
  const layout = useMemo(() => computeGraphLayout(root, mode), [root, mode]);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const dragRef = useRef<{
    pointerId: number;
    x: number;
    y: number;
    bx: number;
    by: number;
    moved: boolean;
  } | null>(null);
  const boxRef = useRef<ViewBox>(INITIAL_BOX);
  const pendingBoxRef = useRef<ViewBox | null>(null);
  const panRafRef = useRef<number | null>(null);
  const endDragTimerRef = useRef<number | null>(null);
  const onSelectRef = useRef(onSelect);
  onSelectRef.current = onSelect;

  const [grabbing, setGrabbing] = useState(false);
  const [hoveredId, setHoveredId] = useState("");
  const [focusedId, setFocusedId] = useState("");
  const [box, setBox] = useState<ViewBox>(INITIAL_BOX);
  const [viewportSize, setViewportSize] = useState<{ width: number; height: number }>({
    width: 0,
    height: 0,
  });

  const userInteractedRef = useRef(false);

  const syncViewportSize = useCallback(() => {
    const el = svgRef.current;
    if (!el) return;
    const width = el.clientWidth;
    const height = el.clientHeight;
    if (width <= 0 || height <= 0) return;
    setViewportSize((prev) =>
      prev.width === width && prev.height === height ? prev : { width, height },
    );
  }, []);

  const cancelPendingPan = useCallback(() => {
    if (panRafRef.current !== null) {
      cancelAnimationFrame(panRafRef.current);
      panRafRef.current = null;
    }
    pendingBoxRef.current = null;
  }, []);

  const commitBox = useCallback(
    (updater: ViewBox | ((prev: ViewBox) => ViewBox)) => {
      cancelPendingPan();
      setBox((prev) => {
        const next = typeof updater === "function" ? updater(prev) : updater;
        boxRef.current = next;
        return next;
      });
    },
    [cancelPendingPan],
  );

  const fit = useCallback(
    (resetInteraction = true) => {
      if (!layout.width || !layout.height) return;
      if (resetInteraction) userInteractedRef.current = false;
      syncViewportSize();
      const el = svgRef.current;
      const aspect = el && el.clientHeight > 0 ? el.clientWidth / el.clientHeight : 1.6;
      let w = layout.width;
      let h = layout.height;
      if (w / h < aspect) w = h * aspect;
      else h = w / aspect;
      commitBox({
        x: layout.minX - (w - layout.width) / 2,
        y: layout.minY - (h - layout.height) / 2,
        w,
        h,
      });
    },
    [layout.width, layout.height, layout.minX, layout.minY, commitBox, syncViewportSize],
  );

  useEffect(() => {
    userInteractedRef.current = false;
    const id = requestAnimationFrame(() => fit(true));
    return () => cancelAnimationFrame(id);
  }, [fit]);

  useEffect(() => {
    const el = svgRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const obs = new ResizeObserver(() => {
      syncViewportSize();
      if (!userInteractedRef.current) fit(false);
    });
    obs.observe(el);
    return () => obs.disconnect();
  }, [fit, syncViewportSize]);

  useEffect(() => {
    const el = svgRef.current;
    if (!el) return;
    const handleWheel = (event: WheelEvent) => {
      if (!layout.width) return;
      event.preventDefault();
      userInteractedRef.current = true;
      const rect = el.getBoundingClientRect();
      const fx = (event.clientX - rect.left) / Math.max(1, rect.width);
      const fy = (event.clientY - rect.top) / Math.max(1, rect.height);
      const factor = Math.exp(Math.sign(event.deltaY) * 0.12);
      commitBox((prev) => {
        const w = Math.min(Math.max(prev.w * factor, 120), layout.width * 4 || 4000);
        const h = (w / prev.w) * prev.h;
        return {
          x: prev.x + (prev.w - w) * fx,
          y: prev.y + (prev.h - h) * fy,
          w,
          h,
        };
      });
    };
    el.addEventListener("wheel", handleWheel, { passive: false });
    return () => el.removeEventListener("wheel", handleWheel);
  }, [layout.width, commitBox]);

  useEffect(() => {
    const endDrag = (event: globalThis.PointerEvent) => {
      const drag = dragRef.current;
      if (!drag || drag.pointerId !== event.pointerId) return;
      setGrabbing(false);
      if (endDragTimerRef.current !== null) {
        window.clearTimeout(endDragTimerRef.current);
      }
      endDragTimerRef.current = window.setTimeout(() => {
        endDragTimerRef.current = null;
        if (dragRef.current?.pointerId === event.pointerId) {
          dragRef.current = null;
        }
      }, 0);
    };
    const cancelDrag = (event: globalThis.PointerEvent) => {
      const drag = dragRef.current;
      if (!drag || drag.pointerId !== event.pointerId) return;
      cancelPendingPan();
      if (endDragTimerRef.current !== null) {
        window.clearTimeout(endDragTimerRef.current);
        endDragTimerRef.current = null;
      }
      dragRef.current = null;
      setGrabbing(false);
    };
    window.addEventListener("pointerup", endDrag);
    window.addEventListener("pointercancel", cancelDrag);
    return () => {
      window.removeEventListener("pointerup", endDrag);
      window.removeEventListener("pointercancel", cancelDrag);
      if (endDragTimerRef.current !== null) {
        window.clearTimeout(endDragTimerRef.current);
        endDragTimerRef.current = null;
      }
      cancelPendingPan();
    };
  }, [cancelPendingPan]);

  const zoomBy = (factor: number) => {
    if (!layout.width) return;
    userInteractedRef.current = true;
    commitBox((prev) => {
      const w = Math.min(Math.max(prev.w * factor, 120), layout.width * 4 || 4000);
      const h = (w / prev.w) * prev.h;
      return {
        x: prev.x + (prev.w - w) * 0.5,
        y: prev.y + (prev.h - h) * 0.5,
        w,
        h,
      };
    });
  };

  const onPointerDown = (event: PointerEvent<SVGSVGElement>) => {
    if (event.button !== 0) return;
    if (endDragTimerRef.current !== null) {
      window.clearTimeout(endDragTimerRef.current);
      endDragTimerRef.current = null;
      dragRef.current = null;
    }
    if (dragRef.current) return;
    userInteractedRef.current = true;
    const current = pendingBoxRef.current ?? boxRef.current;
    dragRef.current = {
      pointerId: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      bx: current.x,
      by: current.y,
      moved: false,
    };
    setGrabbing(true);
  };

  const onPointerMove = (event: PointerEvent<SVGSVGElement>) => {
    const drag = dragRef.current;
    const el = svgRef.current;
    if (!drag || drag.pointerId !== event.pointerId || !el || el.clientWidth <= 0) return;
    const current = boxRef.current;
    const scale = current.w / el.clientWidth;
    const dx = event.clientX - drag.x;
    const dy = event.clientY - drag.y;
    if (Math.abs(dx) + Math.abs(dy) > 3) drag.moved = true;
    pendingBoxRef.current = {
      ...current,
      x: drag.bx - dx * scale,
      y: drag.by - dy * scale,
    };
    if (panRafRef.current === null) {
      panRafRef.current = requestAnimationFrame(() => {
        panRafRef.current = null;
        const next = pendingBoxRef.current;
        pendingBoxRef.current = null;
        if (next) {
          boxRef.current = next;
          setBox(next);
        }
      });
    }
  };

  useEffect(() => {
    setHoveredId("");
    setFocusedId("");
  }, [root, mode]);

  const handleHoverNode = useCallback((id: string) => {
    setHoveredId(id);
  }, []);

  const handleLeaveNode = useCallback((id: string) => {
    setHoveredId((prev) => (prev === id ? "" : prev));
  }, []);

  const handleFocusNode = useCallback((id: string) => {
    setHoveredId("");
    setFocusedId(id);
  }, []);

  const handleBlurNode = useCallback((id: string) => {
    setFocusedId((prev) => (prev === id ? "" : prev));
  }, []);

  const handleClickNode = useCallback((node: GNode) => {
    if (dragRef.current?.moved) return;
    onSelectRef.current(node);
  }, []);

  const handleKeySelectNode = useCallback((node: GNode) => {
    onSelectRef.current(node);
  }, []);

  const rawRenderScale =
    viewportSize.width > 0 && viewportSize.height > 0 && box.w > 0 && box.h > 0
      ? Math.min(viewportSize.width / box.w, viewportSize.height / box.h)
      : 1;
  const renderScale = Math.round(rawRenderScale * 1000) / 1000;
  const radialScales = useMemo(
    () => (mode === "radial" ? computeRadialLabelScales(renderScale) : null),
    [mode, renderScale],
  );

  return (
    <div className="lg-canvas-wrap">
      {topRightAction && <div className="lg-panel-expand-wrap">{topRightAction}</div>}
      <svg
        ref={svgRef}
        className={`lg-svg view-${mode}${grabbing ? " grabbing" : ""}`}
        viewBox={`${box.x} ${box.y} ${box.w} ${box.h}`}
        data-render-scale={mode === "radial" ? String(renderScale) : undefined}
        data-radial-leaf-scale={radialScales ? String(radialScales.leaf) : undefined}
        role="group"
        aria-label="PPT 知识点图谱画布"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
      >
        <defs>
          <filter id="lg-pill-shadow" x="-15%" y="-25%" width="130%" height="160%">
            <feDropShadow dx="0" dy="2" stdDeviation="2.4" floodColor="#0f172a" floodOpacity="0.09" />
          </filter>
        </defs>

        <GraphSceneLayer
          layout={layout}
          mode={mode}
          renderScale={renderScale}
          selectedId={selectedId}
          hoveredId={hoveredId}
          focusedId={focusedId}
          onHoverNode={handleHoverNode}
          onLeaveNode={handleLeaveNode}
          onFocusNode={handleFocusNode}
          onBlurNode={handleBlurNode}
          onClickNode={handleClickNode}
          onKeySelectNode={handleKeySelectNode}
        />
      </svg>

      <div className="lg-legend" aria-hidden="true">
        <span className="lg-leg-item">
          <i className="lg-leg-dot" style={{ background: "#0c7483" }} /> 课程 / 章
        </span>
        <span className="lg-leg-item">
          <i className="lg-leg-dot" style={{ background: "var(--card)", border: "2px solid #0c7483" }} /> 节
        </span>
        <span className="lg-leg-item">
          <i className="lg-leg-dot" style={{ background: "#cfe8ec", border: "1.5px solid #0c7483" }} /> 知识点
        </span>
        <span className="lg-leg-item">
          <i className="lg-leg-dot" style={{ background: "var(--background)", border: "1.5px dashed var(--muted-foreground)" }} /> 未标页
        </span>
      </div>

      <div className="lg-zoom" role="group" aria-label="视图缩放">
        <Button size="icon-xs" variant="ghost" aria-label="放大" title="放大" onClick={() => zoomBy(0.82)}>
          <Plus />
        </Button>
        <Button size="icon-xs" variant="ghost" aria-label="缩小" title="缩小" onClick={() => zoomBy(1.22)}>
          <Minus />
        </Button>
        <Button size="icon-xs" variant="ghost" aria-label="适应窗口" title="适应窗口" onClick={() => fit(true)}>
          <Maximize2 />
        </Button>
      </div>
    </div>
  );
}
