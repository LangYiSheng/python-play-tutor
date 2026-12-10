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
} from "react";
import { Maximize2, Minus, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { pageRanges } from "./graph-layout";
import {
  computeGraphLayout,
  edgePath,
  NODE_RADIUS,
  treeLabelAttrs,
  type GNode,
  type GraphVisualMode,
} from "./studio-graph-layout";
import {
  computeRadialScene,
  hexToRgba,
  nodePathIds,
  type RadialEdge,
  type RadialRingNode,
  type RadialScene,
  type RadialViewMode,
} from "./studio-graph-radial";

type ComputedGraphLayout = ReturnType<typeof computeGraphLayout>;

interface ViewBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

const INITIAL_BOX: ViewBox = { x: -200, y: -150, w: 800, h: 500 };

function readIsDarkTheme(): boolean {
  if (typeof document === "undefined") return false;
  const el = document.documentElement;
  return el.classList.contains("dark") || el.getAttribute("data-theme") === "dark";
}

function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return false;
  }
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function flattenTree(root: GNode | null): GNode[] {
  if (!root) return [];
  const out: GNode[] = [];
  const walk = (n: GNode) => {
    out.push(n);
    for (const c of n.children) walk(c);
  };
  walk(root);
  return out;
}

interface TreeSceneLayerProps {
  layout: ComputedGraphLayout;
  selectedId: string;
  hoveredId: string;
  onHoverNode: (id: string) => void;
  onLeaveNode: (id: string) => void;
  onClickNode: (node: GNode) => void;
  onKeySelectNode: (node: GNode) => void;
}

const TreeSceneLayer = memo(function TreeSceneLayer({
  layout,
  selectedId,
  hoveredId,
  onHoverNode,
  onLeaveNode,
  onClickNode,
  onKeySelectNode,
}: TreeSceneLayerProps) {
  const focusIds = useMemo(() => {
    const out = new Set<string>();
    const addAncestors = (start: GNode | null) => {
      let cur = start;
      while (cur) {
        out.add(cur.id);
        cur = cur.parent;
      }
    };
    const sel = layout.nodes.find((n) => n.id === selectedId) ?? null;
    const hov = layout.nodes.find((n) => n.id === hoveredId) ?? null;
    if (sel) addAncestors(sel);
    if (hov) {
      addAncestors(hov);
      const addSub = (cur: GNode) => {
        out.add(cur.id);
        for (const c of cur.children) addSub(c);
      };
      addSub(hov);
    }
    return out;
  }, [layout.nodes, selectedId, hoveredId]);

  const edges = useMemo(
    () => layout.nodes.filter((n) => n.parent),
    [layout.nodes],
  );

  const hasFocus = Boolean(selectedId || hoveredId);

  return (
    <>
      <g className={`lg-edges${hasFocus ? " dimmed" : ""}`}>
        {edges.map((n) => (
          <path
            key={`e-${n.id}`}
            d={edgePath(n, "tree")}
            style={{ "--edge-color": n.color } as CSSProperties}
            className={`${focusIds.has(n.id) ? "hot " : ""}to-${n.kind}`}
          />
        ))}
      </g>

      {layout.nodes.map((n) => {
        const isSelected = n.id === selectedId;
        const isPath = focusIds.has(n.id);
        const isDim = hasFocus && !isPath;
        const isEmpty = n.kind === "point" && n.pages.length === 0;
        const cls = `lg-node lg-k-${n.kind}${isSelected ? " on" : ""}${isPath ? " path" : ""}${isDim ? " dim" : ""}${isEmpty ? " empty" : ""}`;
        const tip = [
          n.full,
          n.pages.length
            ? `第 ${pageRanges(n.pages)} 页`
            : n.kind === "point"
              ? "暂无页码标记"
              : "",
          n.brief,
        ]
          .filter(Boolean)
          .join("\n");

        const attr = treeLabelAttrs(n);

        const handleKeyDown = (e: KeyboardEvent<SVGGElement>) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            e.stopPropagation();
            onKeySelectNode(n);
          }
        };

        return (
          <g
            key={n.id}
            tabIndex={0}
            role="button"
            aria-label={n.full}
            aria-pressed={isSelected}
            className={cls}
            style={{ "--node-color": n.color } as CSSProperties}
            onPointerEnter={() => onHoverNode(n.id)}
            onPointerLeave={() => onLeaveNode(n.id)}
            onFocus={() => onHoverNode(n.id)}
            onBlur={() => onLeaveNode(n.id)}
            onKeyDown={handleKeyDown}
            onClick={(e) => {
              e.stopPropagation();
              onClickNode(n);
            }}
          >
            <title>{tip}</title>
            {isSelected && (
              <circle
                className="lg-halo"
                cx={n.x}
                cy={n.y}
                r={NODE_RADIUS[n.kind] + 7}
              />
            )}
            <circle
              className="lg-dot"
              cx={n.x}
              cy={n.y}
              r={NODE_RADIUS[n.kind]}
            />
            <text x={attr.x} y={attr.y} textAnchor={attr.anchor}>
              {n.label}
            </text>
          </g>
        );
      })}
    </>
  );
});

interface RadialFocusState {
  active: boolean;
  groupId: string;
  litNodeIds: Set<string>;
  activePathSet: Set<string>;
  selectedNodeId: string;
  hoveredNodeId: string;
}

interface RadialSceneLayerProps {
  scene: RadialScene;
  allTreeNodes: GNode[];
  radialMode: RadialViewMode;
  radialPath: string[];
  selectedId: string;
  hoveredId: string;
  isDark: boolean;
  canReturnAllScope: boolean;
  onHoverNode: (id: string) => void;
  onLeaveNode: (id: string) => void;
  onClickRadialNode: (node: GNode) => void;
  onKeyRadialNode: (node: GNode) => void;
  onDblClickChapter: (chapterId: number) => void;
  onClickCenter: () => void;
}

const RadialSceneLayer = memo(function RadialSceneLayer({
  scene,
  allTreeNodes,
  radialMode,
  radialPath,
  selectedId,
  hoveredId,
  isDark,
  canReturnAllScope,
  onHoverNode,
  onLeaveNode,
  onClickRadialNode,
  onKeyRadialNode,
  onDblClickChapter,
  onClickCenter,
}: RadialSceneLayerProps) {
  const radialFocus = useMemo<RadialFocusState>(() => {
    const visibleMap = new Map<string, RadialRingNode>();
    scene.allNodes.forEach((n) => visibleMap.set(n.id, n));

    const resolveVisible = (node: GNode | null): string => {
      let cur = node;
      while (cur) {
        if (visibleMap.has(cur.id)) return cur.id;
        cur = cur.parent;
      }
      return "";
    };

    const selNode = allTreeNodes.find((n) => n.id === selectedId) ?? null;
    const hovNode = allTreeNodes.find((n) => n.id === hoveredId) ?? null;
    const selVisible = resolveVisible(selNode);
    const hovVisible = resolveVisible(hovNode);

    if (!scene.isExpandAll) {
      const validPath = radialPath.filter((id) => visibleMap.has(id));
      const activePathSet = new Set(validPath);
      if (!validPath.length) {
        return {
          active: false,
          groupId: "",
          litNodeIds: new Set<string>(),
          activePathSet,
          selectedNodeId: selVisible,
          hoveredNodeId: hovVisible,
        };
      }
      const litNodeIds = new Set<string>(validPath);
      const outerRing = scene.rings[scene.rings.length - 1];
      if (
        outerRing &&
        outerRing.depth === scene.maxVisibleRing &&
        scene.maxVisibleRing > 1
      ) {
        outerRing.nodes.forEach((n) => litNodeIds.add(n.id));
      }
      const focusId = validPath[validPath.length - 1];
      const groupId = visibleMap.get(focusId)?.groupId ?? validPath[0] ?? "";
      return {
        active: true,
        groupId,
        litNodeIds,
        activePathSet,
        selectedNodeId: selVisible || focusId,
        hoveredNodeId: hovVisible,
      };
    }

    const focusId = hovVisible || selVisible;
    if (!focusId) {
      return {
        active: false,
        groupId: "",
        litNodeIds: new Set<string>(),
        activePathSet: new Set<string>(),
        selectedNodeId: "",
        hoveredNodeId: "",
      };
    }

    const litNodeIds = new Set<string>();
    const focusEntry = visibleMap.get(focusId);
    if (!focusEntry) {
      return {
        active: false,
        groupId: "",
        litNodeIds,
        activePathSet: litNodeIds,
        selectedNodeId: selVisible,
        hoveredNodeId: hovVisible,
      };
    }
    let anc: GNode | null = focusEntry.node;
    while (anc) {
      if (visibleMap.has(anc.id)) litNodeIds.add(anc.id);
      anc = anc.parent;
    }
    const addDesc = (cur: GNode) => {
      if (visibleMap.has(cur.id)) litNodeIds.add(cur.id);
      cur.children.forEach(addDesc);
    };
    addDesc(focusEntry.node);

    return {
      active: true,
      groupId: focusEntry.groupId,
      litNodeIds,
      activePathSet: litNodeIds,
      selectedNodeId: selVisible,
      hoveredNodeId: hovVisible,
    };
  }, [scene, allTreeNodes, radialPath, selectedId, hoveredId]);

  const isNodeLit = (nodeId: string) =>
    !radialFocus.active || radialFocus.litNodeIds.has(nodeId);

  const isEdgeLit = (e: RadialEdge) =>
    !radialFocus.active ||
    (radialFocus.litNodeIds.has(e.targetId) &&
      (e.sourceId === "root" || radialFocus.litNodeIds.has(e.sourceId)));

  const centerTitle =
    radialMode === "progressive" && radialPath.length > 0
      ? "点击收起回第一层同心圆"
      : canReturnAllScope
        ? "点击返回整门课程全景"
        : "点击取消选中 / 居中适配";

  return (
    <>
      <defs>
        {scene.edges.map((e, idx) => {
          const lit = isEdgeLit(e);
          const stop0Opacity = scene.isExpandAll
            ? e.depth === 1
              ? 0.78
              : e.depth === 2
                ? 0.64
                : 0.56
            : lit
              ? 0.82
              : 0.45;
          const stop1Opacity = scene.isExpandAll
            ? e.depth === 1
              ? 0.68
              : e.depth === 2
                ? 0.44
                : 0.34
            : lit
              ? 0.62
              : 0.3;
          return (
            <linearGradient
              key={e.id}
              id={`gp-af-grad-${idx}`}
              gradientUnits="userSpaceOnUse"
              x1={e.x1}
              y1={e.y1}
              x2={e.x2}
              y2={e.y2}
            >
              <stop
                offset="0%"
                stopColor={e.color}
                stopOpacity={stop0Opacity}
              />
              <stop
                offset="100%"
                stopColor={e.color}
                stopOpacity={stop1Opacity}
              />
            </linearGradient>
          );
        })}
      </defs>

      <g className="af-layer-backdrop" aria-hidden="true">
        {isDark &&
          scene.stars.map((st, si) => (
            <circle
              key={`st-${si}`}
              cx={st.cx.toFixed(1)}
              cy={st.cy.toFixed(1)}
              r={st.r}
              fill="#cbd5e1"
              opacity={st.opacity}
            />
          ))}

        {scene.sectors.map((sec) => {
          const nebulaCls = [
            "af-nebula",
            scene.isExpandAll ? "soft" : "",
            scene.isExpandAll &&
            radialFocus.active &&
            radialFocus.groupId === sec.groupId
              ? "active"
              : "",
            scene.isExpandAll &&
            radialFocus.active &&
            radialFocus.groupId !== sec.groupId
              ? "dimmed"
              : "",
          ]
            .filter(Boolean)
            .join(" ");
          return (
            <path
              key={sec.key}
              d={sec.nebulaD}
              fill={sec.color}
              className={nebulaCls}
            />
          );
        })}

        {scene.rings.map((rg) => {
          const orbitCls = [
            "af-orbit",
            !scene.isExpandAll && rg.isOuterFresh && rg.depth > 1
              ? "outer-fresh"
              : "",
            !scene.isExpandAll && scene.maxVisibleRing > rg.depth
              ? "inner-dimmed"
              : "",
            scene.isExpandAll && rg.depth === 1 ? "all-r1" : "",
          ]
            .filter(Boolean)
            .join(" ");
          return (
            <circle
              key={`orb-${rg.depth}-${scene.isExpandAll ? "all" : "pr"}`}
              cx={0}
              cy={0}
              r={rg.r}
              className={orbitCls}
            />
          );
        })}

        {scene.isExpandAll &&
          scene.sectors
            .filter((s) => s.arcD)
            .map((sec) => (
              <path
                key={`arc-${sec.key}`}
                d={sec.arcD}
                stroke={sec.color}
                strokeWidth={1}
                className={`af-constellation${radialFocus.active && radialFocus.groupId !== sec.groupId ? " dimmed" : ""}`}
              />
            ))}
      </g>

      <g className="af-layer-edges">
        {scene.edges.map((e, idx) => {
          const lit = isEdgeLit(e);
          const strokeWidth = scene.isExpandAll
            ? radialFocus.active && lit
              ? e.depth === 1
                ? 2.5
                : e.depth === 2
                  ? 1.95
                  : 1.6
              : e.depth === 1
                ? 1.9
                : e.depth === 2
                  ? 1.3
                  : 0.95
            : lit
              ? e.depth === 1
                ? 2.15
                : 1.7
              : e.depth === 1
                ? 1.6
                : 1.25;
          const cls = [
            "af-edge",
            radialFocus.active && !lit ? "dimmed" : "",
            !scene.isExpandAll && e.isFresh ? "fresh" : "",
          ]
            .filter(Boolean)
            .join(" ");
          return (
            <path
              key={e.id}
              d={e.d}
              stroke={`url(#gp-af-grad-${idx})`}
              strokeWidth={strokeWidth}
              filter={
                isDark && radialFocus.active && lit
                  ? "url(#gp-star-glow)"
                  : undefined
              }
              className={cls}
            />
          );
        })}
      </g>

      <g className="af-layer-nodes">
        {scene.allNodes.map((n) => {
          const lit = isNodeLit(n.id);
          const isSelected = radialFocus.selectedNodeId === n.id;
          const isHovered = radialFocus.hoveredNodeId === n.id;
          const cls = [
            "af-node",
            radialFocus.active && !lit ? "dimmed" : "",
            isHovered ? "hovered" : "",
            isSelected ? "selected" : "",
            !scene.isExpandAll && n.isFresh ? "fresh" : "",
          ]
            .filter(Boolean)
            .join(" ");
          const tip = [
            n.node.full,
            n.node.pages.length
              ? `第 ${pageRanges(n.node.pages)} 页`
              : n.node.kind === "point"
                ? "暂无页码标记"
                : "",
            !scene.isExpandAll && n.hasChildren
              ? "点击展开/收起下一层同心圆"
              : "",
            scene.scopeMode === "course" && n.node.kind === "chapter"
              ? "双击进入本章视图"
              : "",
            n.node.brief,
          ]
            .filter(Boolean)
            .join("\n");

          const handleKeyDown = (e: KeyboardEvent<SVGGElement>) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              e.stopPropagation();
              onKeyRadialNode(n.node);
            }
          };

          return (
            <g
              key={`rn-${n.id}`}
              tabIndex={0}
              role="button"
              aria-label={n.node.full}
              aria-pressed={isSelected}
              className={cls}
              data-group={n.groupId}
              data-id={n.id}
              data-ring={n.ring}
              onPointerEnter={() => onHoverNode(n.id)}
              onPointerLeave={() => onLeaveNode(n.id)}
              onFocus={() => onHoverNode(n.id)}
              onBlur={() => onLeaveNode(n.id)}
              onKeyDown={handleKeyDown}
              onClick={(e) => {
                e.stopPropagation();
                onClickRadialNode(n.node);
              }}
              onDoubleClick={(e) => {
                e.stopPropagation();
                if (
                  scene.scopeMode === "course" &&
                  n.node.kind === "chapter" &&
                  n.node.chapterId !== null
                ) {
                  onDblClickChapter(n.node.chapterId);
                }
              }}
            >
              <title>{tip}</title>
              {n.ring === 1 ? (
                <>
                  <circle
                    cx={n.x.toFixed(2)}
                    cy={n.y.toFixed(2)}
                    r={scene.isExpandAll ? 12.5 : 13.5}
                    fill={hexToRgba(n.color, isDark ? 0.2 : 0.12)}
                  />
                  <circle
                    cx={n.x.toFixed(2)}
                    cy={n.y.toFixed(2)}
                    r={scene.isExpandAll ? 9.2 : 9.8}
                    fill="none"
                    stroke={hexToRgba(n.color, isDark ? 0.44 : 0.3)}
                    strokeWidth={1}
                  />
                  {isSelected && (
                    <circle
                      className="af-sel-halo"
                      cx={n.x.toFixed(2)}
                      cy={n.y.toFixed(2)}
                      r={12}
                    />
                  )}
                  <circle
                    cx={n.x.toFixed(2)}
                    cy={n.y.toFixed(2)}
                    r={
                      scene.isExpandAll
                        ? scene.scopeMode === "course"
                          ? 6.2
                          : 5.6
                        : 6.6
                    }
                    fill={
                      scene.scopeMode === "course" || !scene.isExpandAll
                        ? n.color
                        : "var(--af-node-surface)"
                    }
                    stroke={
                      scene.scopeMode === "course" || !scene.isExpandAll
                        ? "var(--af-node-surface)"
                        : n.color
                    }
                    strokeWidth={2}
                    filter={
                      isDark && lit ? "url(#gp-star-glow)" : undefined
                    }
                  />
                </>
              ) : n.hasChildren ? (
                <>
                  {!scene.isExpandAll && (
                    <circle
                      cx={n.x.toFixed(2)}
                      cy={n.y.toFixed(2)}
                      r={8.6}
                      fill={hexToRgba(n.color, isDark ? 0.18 : 0.11)}
                    />
                  )}
                  {isSelected && (
                    <circle
                      className="af-sel-halo"
                      cx={n.x.toFixed(2)}
                      cy={n.y.toFixed(2)}
                      r={scene.isExpandAll ? 8.2 : 9.8}
                    />
                  )}
                  <circle
                    cx={n.x.toFixed(2)}
                    cy={n.y.toFixed(2)}
                    r={scene.isExpandAll ? 4.6 : 5.5}
                    fill={
                      !scene.isExpandAll && radialFocus.activePathSet.has(n.id)
                        ? n.color
                        : "var(--af-node-surface)"
                    }
                    stroke={
                      !scene.isExpandAll && radialFocus.activePathSet.has(n.id)
                        ? "var(--af-node-surface)"
                        : n.color
                    }
                    strokeWidth={1.9}
                    filter={
                      isDark && lit ? "url(#gp-star-glow)" : undefined
                    }
                  />
                </>
              ) : (
                <>
                  {isSelected && (
                    <circle
                      className="af-sel-halo"
                      cx={n.x.toFixed(2)}
                      cy={n.y.toFixed(2)}
                      r={
                        scene.isExpandAll && n.labelMode === "radial-out"
                          ? 6.8
                          : 8.4
                      }
                    />
                  )}
                  <circle
                    cx={n.x.toFixed(2)}
                    cy={n.y.toFixed(2)}
                    r={
                      scene.isExpandAll && n.labelMode === "radial-out"
                        ? 3.2
                        : 4.5
                    }
                    fill={
                      n.hasPages
                        ? hexToRgba(n.color, isDark ? 0.34 : 0.22)
                        : "var(--af-halo)"
                    }
                    stroke={
                      n.hasPages ? n.color : "var(--muted-foreground)"
                    }
                    strokeWidth={
                      scene.isExpandAll && n.labelMode === "radial-out"
                        ? 1.5
                        : 1.85
                    }
                    strokeDasharray={n.hasPages ? undefined : "2.2 2"}
                  />
                </>
              )}
            </g>
          );
        })}
      </g>

      <g className="af-layer-labels" aria-hidden="true">
        {scene.allNodes.map((n) => {
          const lit = isNodeLit(n.id);
          const isSelected = radialFocus.selectedNodeId === n.id;
          const isHovered = radialFocus.hoveredNodeId === n.id;
          const cls = [
            "af-node",
            radialFocus.active && !lit ? "dimmed" : "",
            isHovered ? "hovered" : "",
            isSelected ? "selected" : "",
            !scene.isExpandAll && n.isFresh ? "fresh" : "",
          ]
            .filter(Boolean)
            .join(" ");

          return (
            <g
              key={`rl-${n.id}`}
              className={cls}
              data-group={n.groupId}
              data-id={n.id}
              data-ring={n.ring}
              onPointerEnter={() => onHoverNode(n.id)}
              onPointerLeave={() => onLeaveNode(n.id)}
              onClick={(e) => {
                e.stopPropagation();
                onClickRadialNode(n.node);
              }}
              onDoubleClick={(e) => {
                e.stopPropagation();
                if (
                  scene.scopeMode === "course" &&
                  n.node.kind === "chapter" &&
                  n.node.chapterId !== null
                ) {
                  onDblClickChapter(n.node.chapterId);
                }
              }}
            >
              {n.labelMode === "radial-in" || n.labelMode === "radial-out" ? (
                <g
                  transform={`translate(${n.x.toFixed(2)} ${n.y.toFixed(2)}) rotate(${n.rot.toFixed(2)})`}
                >
                  <text
                    x={
                      n.labelMode === "radial-out"
                        ? n.flip
                          ? -8
                          : 8
                        : n.flip
                          ? 9
                          : -9
                    }
                    y={0}
                    textAnchor={
                      n.labelMode === "radial-out"
                        ? n.flip
                          ? "end"
                          : "start"
                        : n.flip
                          ? "start"
                          : "end"
                    }
                    className={`af-label ${n.labelMode === "radial-out" ? "af-r3-label" : "af-r2-radial-label"}`}
                  >
                    {n.label}
                  </text>
                </g>
              ) : (
                <text
                  x={n.labelPos.lx.toFixed(2)}
                  y={n.labelPos.ly.toFixed(2)}
                  textAnchor={n.labelPos.anchor}
                  className={`af-label ${
                    n.ring === 1
                      ? "af-r1-label"
                      : n.hasChildren
                        ? "af-r2-branch-label"
                        : "af-r2-label"
                  }`}
                >
                  {n.labelPos.showMeta && n.metaText ? (
                    n.labelPos.anchor === "start" ? (
                      <>
                        <tspan className="af-lbl-main">{n.label}</tspan>
                        <tspan dx={7} className="af-r2-meta">
                          {n.metaText}
                        </tspan>
                      </>
                    ) : (
                      <>
                        <tspan className="af-r2-meta">{n.metaText}</tspan>
                        <tspan dx={7} className="af-lbl-main">
                          {n.label}
                        </tspan>
                      </>
                    )
                  ) : (
                    <tspan className="af-lbl-main">{n.label}</tspan>
                  )}
                </text>
              )}
            </g>
          );
        })}
      </g>

      <g className="af-layer-center">
        <g
          className="af-center"
          tabIndex={0}
          role="button"
          aria-label={centerTitle}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              e.stopPropagation();
              onClickCenter();
            }
          }}
          onClick={(e) => {
            e.stopPropagation();
            onClickCenter();
          }}
        >
          <title>{centerTitle}</title>
          <circle
            cx={0}
            cy={0}
            r={scene.R0 + 6.5}
            className="af-center-compass"
          />
          <circle
            cx={0}
            cy={0}
            r={scene.R0}
            className="af-center-disc"
            filter="url(#gp-af-med-shadow)"
          />
          <circle
            cx={0}
            cy={0}
            r={scene.R0 - 3.8}
            className="af-center-inner"
          />
          {scene.coreTitleLines.map((ln, li) => (
            <text
              key={`ct-${li}`}
              x={0}
              y={(scene.coreTitleLines.length === 1 ? -7 : -13) + li * 16}
              textAnchor="middle"
              dominantBaseline="central"
              className="af-center-title"
            >
              {ln}
            </text>
          ))}
          <text
            x={0}
            y={scene.coreTitleLines.length === 1 ? 14 : 20}
            textAnchor="middle"
            dominantBaseline="central"
            className="af-center-sub"
          >
            {scene.coreSub}
          </text>
        </g>
      </g>
    </>
  );
});

export interface StudioGraphCanvasProps {
  root: GNode | null;
  mode: GraphVisualMode;
  selectedId: string;
  onSelect: (node: GNode) => void;
  radialMode?: RadialViewMode;
  radialPath?: string[];
  onRadialModeChange?: (next: RadialViewMode) => void;
  onRadialPathChange?: (next: string[]) => void;
  onClearSelection?: () => void;
  onDrillChapter?: (chapterId: number) => void;
  onReturnAllScope?: () => void;
  canReturnAllScope?: boolean;
  chapterIndex?: number;
}

export function StudioGraphCanvas({
  root,
  mode,
  selectedId,
  onSelect,
  radialMode: controlledRadialMode,
  radialPath: controlledRadialPath,
  onRadialModeChange,
  onRadialPathChange,
  onClearSelection,
  onDrillChapter,
  onReturnAllScope,
  canReturnAllScope = false,
  chapterIndex = 0,
}: StudioGraphCanvasProps) {
  const [internalRadialMode, setInternalRadialMode] =
    useState<RadialViewMode>("progressive");
  const [internalRadialPath, setInternalRadialPath] = useState<string[]>([]);
  const [isDark, setIsDark] = useState<boolean>(readIsDarkTheme);
  const [fontTick, setFontTick] = useState(0);

  const effectiveRadialMode = controlledRadialMode ?? internalRadialMode;
  const effectiveRadialPath = controlledRadialPath ?? internalRadialPath;

  const setRadialModeState = useCallback(
    (next: RadialViewMode) => {
      if (onRadialModeChange) onRadialModeChange(next);
      else setInternalRadialMode(next);
    },
    [onRadialModeChange],
  );

  const setRadialPathState = useCallback(
    (next: string[]) => {
      if (onRadialPathChange) onRadialPathChange(next);
      else setInternalRadialPath(next);
    },
    [onRadialPathChange],
  );

  useEffect(() => {
    if (typeof document === "undefined") return;
    setIsDark(readIsDarkTheme());
    let observer: MutationObserver | null = null;
    if (typeof MutationObserver !== "undefined") {
      observer = new MutationObserver(() => setIsDark(readIsDarkTheme()));
      observer.observe(document.documentElement, {
        attributes: true,
        attributeFilter: ["class", "data-theme"],
      });
    }
    let alive = true;
    if ("fonts" in document && document.fonts?.ready) {
      void document.fonts.ready.then(() => {
        if (alive) setFontTick((t) => t + 1);
      });
    }
    return () => {
      alive = false;
      observer?.disconnect();
    };
  }, []);

  const allTreeNodes = useMemo(() => flattenTree(root), [root]);

  const treeLayout = useMemo(
    () => (mode === "tree" ? computeGraphLayout(root, "tree") : null),
    [root, mode],
  );

  const radialScene = useMemo(() => {
    void fontTick;
    if (mode !== "radial") return null;
    return computeRadialScene(
      root,
      effectiveRadialMode,
      effectiveRadialPath,
      isDark,
      chapterIndex,
    );
  }, [
    root,
    mode,
    effectiveRadialMode,
    effectiveRadialPath,
    isDark,
    chapterIndex,
    fontTick,
  ]);

  const bounds = useMemo(() => {
    if (mode === "radial" && radialScene) {
      return {
        width: radialScene.maxX - radialScene.minX,
        height: radialScene.maxY - radialScene.minY,
        minX: radialScene.minX,
        minY: radialScene.minY,
      };
    }
    if (treeLayout) {
      return {
        width: treeLayout.width,
        height: treeLayout.height,
        minX: treeLayout.minX,
        minY: treeLayout.minY,
      };
    }
    return { width: 0, height: 0, minX: 0, minY: 0 };
  }, [mode, radialScene, treeLayout]);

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
  const fitAnimRef = useRef<number | null>(null);
  const fitReadyRef = useRef(false);
  const pendingAnimateFitRef = useRef(false);
  const endDragTimerRef = useRef<number | null>(null);
  const onSelectRef = useRef(onSelect);
  onSelectRef.current = onSelect;
  const onClearSelectionRef = useRef(onClearSelection);
  onClearSelectionRef.current = onClearSelection;

  const [grabbing, setGrabbing] = useState(false);
  const [hoveredId, setHoveredId] = useState("");
  const [box, setBox] = useState<ViewBox>(INITIAL_BOX);

  const userInteractedRef = useRef(false);

  const cancelFitAnim = useCallback(() => {
    if (fitAnimRef.current !== null) {
      cancelAnimationFrame(fitAnimRef.current);
      fitAnimRef.current = null;
    }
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
      cancelFitAnim();
      cancelPendingPan();
      setBox((prev) => {
        const next = typeof updater === "function" ? updater(prev) : updater;
        boxRef.current = next;
        return next;
      });
    },
    [cancelFitAnim, cancelPendingPan],
  );

  const computeTargetFitBox = useCallback((): ViewBox | null => {
    if (!bounds.width || !bounds.height) return null;
    const el = svgRef.current;
    const aspect =
      el && el.clientHeight > 0 ? el.clientWidth / el.clientHeight : 1.6;
    let w = bounds.width;
    let h = bounds.height;
    if (w / h < aspect) w = h * aspect;
    else h = w / aspect;
    return {
      x: bounds.minX - (w - bounds.width) / 2,
      y: bounds.minY - (h - bounds.height) / 2,
      w,
      h,
    };
  }, [bounds.width, bounds.height, bounds.minX, bounds.minY]);

  const fit = useCallback(
    (resetInteraction = true, animate = false) => {
      const target = computeTargetFitBox();
      if (!target) return;
      if (resetInteraction) userInteractedRef.current = false;
      cancelFitAnim();
      cancelPendingPan();
      if (
        !animate ||
        !fitReadyRef.current ||
        prefersReducedMotion() ||
        typeof performance === "undefined"
      ) {
        boxRef.current = target;
        setBox(target);
        fitReadyRef.current = true;
        return;
      }
      const start = { ...boxRef.current };
      const t0 = performance.now();
      const dur = 260;
      const step = (now: number) => {
        const raw = Math.min(1, (now - t0) / dur);
        const t = 1 - Math.pow(1 - raw, 3);
        const next: ViewBox = {
          x: start.x + (target.x - start.x) * t,
          y: start.y + (target.y - start.y) * t,
          w: start.w + (target.w - start.w) * t,
          h: start.h + (target.h - start.h) * t,
        };
        boxRef.current = next;
        setBox(next);
        if (raw < 1) {
          fitAnimRef.current = requestAnimationFrame(step);
        } else {
          fitAnimRef.current = null;
        }
      };
      fitAnimRef.current = requestAnimationFrame(step);
    },
    [computeTargetFitBox, cancelFitAnim, cancelPendingPan],
  );

  useEffect(() => {
    userInteractedRef.current = false;
    const animate = pendingAnimateFitRef.current;
    pendingAnimateFitRef.current = false;
    const id = requestAnimationFrame(() => fit(true, animate));
    return () => cancelAnimationFrame(id);
  }, [fit]);

  useEffect(() => {
    const el = svgRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const obs = new ResizeObserver(() => {
      if (!userInteractedRef.current) fit(false, false);
    });
    obs.observe(el);
    return () => obs.disconnect();
  }, [fit]);

  useEffect(() => {
    const el = svgRef.current;
    if (!el) return;
    const handleWheel = (event: WheelEvent) => {
      if (!bounds.width) return;
      event.preventDefault();
      userInteractedRef.current = true;
      const rect = el.getBoundingClientRect();
      const fx = (event.clientX - rect.left) / Math.max(1, rect.width);
      const fy = (event.clientY - rect.top) / Math.max(1, rect.height);
      const factor = Math.exp(Math.sign(event.deltaY) * 0.12);
      commitBox((prev) => {
        const w = Math.min(
          Math.max(prev.w * factor, 120),
          bounds.width * 4 || 4000,
        );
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
  }, [bounds.width, commitBox]);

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
      cancelFitAnim();
      cancelPendingPan();
    };
  }, [cancelFitAnim, cancelPendingPan]);

  const zoomBy = (factor: number) => {
    if (!bounds.width) return;
    userInteractedRef.current = true;
    commitBox((prev) => {
      const w = Math.min(
        Math.max(prev.w * factor, 120),
        bounds.width * 4 || 4000,
      );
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
    cancelFitAnim();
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
    if (!drag || drag.pointerId !== event.pointerId || !el || el.clientWidth <= 0)
      return;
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

  const handleHoverNode = useCallback((id: string) => {
    setHoveredId(id);
  }, []);

  const handleLeaveNode = useCallback((id: string) => {
    setHoveredId((prev) => (prev === id ? "" : prev));
  }, []);

  const handleClickTreeNode = useCallback((node: GNode) => {
    if (dragRef.current?.moved) return;
    onSelectRef.current(node);
  }, []);

  const handleKeyTreeNode = useCallback((node: GNode) => {
    onSelectRef.current(node);
  }, []);

  const collapseProgressiveToRoot = useCallback(() => {
    pendingAnimateFitRef.current = true;
    setRadialModeState("progressive");
    setRadialPathState([]);
    setHoveredId("");
    onClearSelectionRef.current?.();
  }, [setRadialModeState, setRadialPathState]);

  const jumpToRadialDepth = useCallback(
    (depth: number) => {
      pendingAnimateFitRef.current = true;
      setRadialModeState("progressive");
      if (depth <= 0) {
        setRadialPathState([]);
        onClearSelectionRef.current?.();
        return;
      }
      const next = effectiveRadialPath.slice(0, depth);
      setRadialPathState(next);
      const tailId = next[next.length - 1] ?? "";
      const tailNode = allTreeNodes.find((n) => n.id === tailId);
      if (tailNode) onSelectRef.current(tailNode);
      else onClearSelectionRef.current?.();
    },
    [effectiveRadialPath, allTreeNodes, setRadialModeState, setRadialPathState],
  );

  const activateRadialNode = useCallback(
    (node: GNode) => {
      if (effectiveRadialMode === "all") {
        onSelectRef.current(node);
        return;
      }
      const currentTail = effectiveRadialPath[effectiveRadialPath.length - 1];
      if (currentTail === node.id) {
        pendingAnimateFitRef.current = true;
        const next = effectiveRadialPath.slice(0, -1);
        setRadialPathState(next);
        const newTailId = next[next.length - 1] ?? "";
        const newTailNode = allTreeNodes.find((x) => x.id === newTailId);
        if (newTailNode) onSelectRef.current(newTailNode);
        else onClearSelectionRef.current?.();
        return;
      }
      pendingAnimateFitRef.current = true;
      setRadialPathState(nodePathIds(node));
      onSelectRef.current(node);
    },
    [effectiveRadialMode, effectiveRadialPath, allTreeNodes, setRadialPathState],
  );

  const handleClickRadialNode = useCallback(
    (node: GNode) => {
      if (dragRef.current?.moved) return;
      activateRadialNode(node);
    },
    [activateRadialNode],
  );

  const handleClickCenter = useCallback(() => {
    if (dragRef.current?.moved) return;
    if (effectiveRadialMode === "progressive" && effectiveRadialPath.length > 0) {
      collapseProgressiveToRoot();
      return;
    }
    if (effectiveRadialMode === "all" && selectedId) {
      onClearSelectionRef.current?.();
      return;
    }
    if (canReturnAllScope && onReturnAllScope) {
      onReturnAllScope();
      return;
    }
    fit(true, true);
  }, [
    effectiveRadialMode,
    effectiveRadialPath.length,
    collapseProgressiveToRoot,
    selectedId,
    canReturnAllScope,
    onReturnAllScope,
    fit,
  ]);

  const handleSvgClick = useCallback(() => {
    if (dragRef.current?.moved || mode !== "radial") return;
    if (effectiveRadialMode === "progressive") {
      if (effectiveRadialPath.length > 0 || selectedId) {
        collapseProgressiveToRoot();
      }
    } else if (selectedId) {
      onClearSelectionRef.current?.();
    }
  }, [
    mode,
    effectiveRadialMode,
    effectiveRadialPath.length,
    selectedId,
    collapseProgressiveToRoot,
  ]);

  const radialBreadcrumbs = useMemo(() => {
    if (
      mode !== "radial" ||
      effectiveRadialMode !== "progressive" ||
      !effectiveRadialPath.length
    ) {
      return [];
    }
    const byId = new Map(allTreeNodes.map((n) => [n.id, n]));
    const out: { id: string; label: string; depth: number }[] = [];
    effectiveRadialPath.forEach((id, idx) => {
      const n = byId.get(id);
      if (n) out.push({ id: n.id, label: n.label, depth: idx + 1 });
    });
    return out;
  }, [mode, effectiveRadialMode, effectiveRadialPath, allTreeNodes]);

  return (
    <div className="lg-canvas-wrap">
      {mode === "radial" && radialBreadcrumbs.length > 0 && (
        <nav className="radial-crumbs" aria-label="展开层级路径">
          <button
            type="button"
            className="rc-btn"
            onClick={() => jumpToRadialDepth(0)}
          >
            一级全览
          </button>
          {radialBreadcrumbs.map((c, ci) => (
            <span key={c.id} className="inline-flex items-center gap-0.5">
              <span className="rc-sep" aria-hidden="true">
                ›
              </span>
              <button
                type="button"
                className={`rc-btn${ci === radialBreadcrumbs.length - 1 ? " current" : ""}`}
                onClick={() => jumpToRadialDepth(c.depth)}
              >
                {c.label}
              </button>
            </span>
          ))}
        </nav>
      )}

      <svg
        ref={svgRef}
        className={`lg-svg view-${mode}${grabbing ? " grabbing" : ""}${isDark ? " is-dark" : ""}`}
        viewBox={`${box.x} ${box.y} ${box.w} ${box.h}`}
        role="group"
        aria-label="PPT 知识点图谱画布"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onClick={handleSvgClick}
      >
        <defs>
          <filter
            id="gp-af-med-shadow"
            x="-30%"
            y="-30%"
            width="160%"
            height="160%"
          >
            <feDropShadow
              dx="0"
              dy="4"
              stdDeviation="7"
              floodColor={isDark ? "#000000" : "#0f172a"}
              floodOpacity={isDark ? "0.48" : "0.09"}
            />
          </filter>
          <filter
            id="gp-star-glow"
            x="-50%"
            y="-50%"
            width="200%"
            height="200%"
          >
            <feGaussianBlur stdDeviation="2.8" result="blur" />
            <feMerge>
              <feMergeNode in="blur" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
        </defs>

        {mode === "radial" && radialScene ? (
          <RadialSceneLayer
            scene={radialScene}
            allTreeNodes={allTreeNodes}
            radialMode={effectiveRadialMode}
            radialPath={effectiveRadialPath}
            selectedId={selectedId}
            hoveredId={hoveredId}
            isDark={isDark}
            canReturnAllScope={canReturnAllScope}
            onHoverNode={handleHoverNode}
            onLeaveNode={handleLeaveNode}
            onClickRadialNode={handleClickRadialNode}
            onKeyRadialNode={activateRadialNode}
            onDblClickChapter={(cid) => onDrillChapter?.(cid)}
            onClickCenter={handleClickCenter}
          />
        ) : treeLayout ? (
          <TreeSceneLayer
            layout={treeLayout}
            selectedId={selectedId}
            hoveredId={hoveredId}
            onHoverNode={handleHoverNode}
            onLeaveNode={handleLeaveNode}
            onClickNode={handleClickTreeNode}
            onKeySelectNode={handleKeyTreeNode}
          />
        ) : null}
      </svg>

      <div className="lg-legend" aria-hidden="true">
        {mode === "radial" && radialScene ? (
          !radialScene.isExpandAll ? (
            <>
              {radialScene.scopeMode === "course" && (
                <span className="lg-leg-item">
                  <i className="lg-leg-dot lg-leg-chapter" /> 章
                </span>
              )}
              <span className="lg-leg-item">
                <i className="lg-leg-dot lg-leg-section" /> 节
              </span>
              <span className="lg-leg-item">
                <i className="lg-leg-dot lg-leg-point" /> 知识点
              </span>
              <span className="lg-leg-item lg-leg-hint">
                {radialScene.maxVisibleRing <= 1
                  ? "点击节点逐层展开外环，或切「全部展开」"
                  : `已展开至第 ${radialScene.maxVisibleRing} 层 · 点其余分支切换，点空白收起`}
              </span>
            </>
          ) : radialScene.scopeMode === "course" ? (
            <>
              <span className="lg-leg-item">
                <i className="lg-leg-dot lg-leg-chapter" /> 章
              </span>
              <span className="lg-leg-item">
                <i className="lg-leg-dot lg-leg-section" /> 节
              </span>
              <span className="lg-leg-item">
                <i className="lg-leg-dot lg-leg-point" /> 知识点
              </span>
              <span className="lg-leg-item">
                <i className="lg-leg-dot lg-leg-empty" /> 未标页
              </span>
              <span className="lg-leg-item lg-leg-hint">
                悬停或点击聚焦分支 · 双击章进入单章
              </span>
            </>
          ) : (
            <>
              <span className="lg-leg-item">
                <i className="lg-leg-dot lg-leg-section" /> 节
              </span>
              <span className="lg-leg-item">
                <i className="lg-leg-dot lg-leg-point" /> 知识点
              </span>
              <span className="lg-leg-item">
                <i className="lg-leg-dot lg-leg-empty" /> 未标页
              </span>
              {canReturnAllScope && (
                <span className="lg-leg-item lg-leg-hint">点击圆心返回全景</span>
              )}
            </>
          )
        ) : (
          <>
            <span className="lg-leg-item">
              <i className="lg-leg-dot lg-leg-chapter" /> 课程 / 章
            </span>
            <span className="lg-leg-item">
              <i className="lg-leg-dot lg-leg-section" /> 节
            </span>
            <span className="lg-leg-item">
              <i className="lg-leg-dot lg-leg-point" /> 知识点
            </span>
            <span className="lg-leg-item">
              <i className="lg-leg-dot lg-leg-empty" /> 未标页
            </span>
          </>
        )}
        {selectedId && (
          <span className="lg-leg-item">
            <i className="lg-leg-dot lg-leg-selected" /> 当前选中
          </span>
        )}
      </div>

      <div className="lg-zoom" role="group" aria-label="视图缩放">
        {mode === "radial" &&
          (effectiveRadialMode === "all" || effectiveRadialPath.length > 0) && (
            <button
              type="button"
              className="lg-zoom-back-btn"
              title="收回到仅展示第一层同心圆"
              onClick={collapseProgressiveToRoot}
            >
              收起至一层
            </button>
          )}
        {mode === "radial" && canReturnAllScope && onReturnAllScope && (
          <button
            type="button"
            className="lg-zoom-back-btn"
            title="返回整门课程全景"
            onClick={onReturnAllScope}
          >
            返回全景
          </button>
        )}
        <Button
          size="icon-xs"
          variant="ghost"
          aria-label="放大"
          title="放大"
          onClick={() => zoomBy(0.82)}
        >
          <Plus />
        </Button>
        <Button
          size="icon-xs"
          variant="ghost"
          aria-label="缩小"
          title="缩小"
          onClick={() => zoomBy(1.22)}
        >
          <Minus />
        </Button>
        <Button
          size="icon-xs"
          variant="ghost"
          aria-label="适应窗口"
          title="适应窗口"
          onClick={() => fit(true, true)}
        >
          <Maximize2 />
        </Button>
      </div>
    </div>
  );
}
