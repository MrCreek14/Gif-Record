import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { Check, CursorClick, WarningCircle, X } from "@phosphor-icons/react";
import { cursorPosition } from "@tauri-apps/api/window";
import { getBridge } from "./bridge";
import {
  HANDLES,
  MIN_SIZE,
  clampRegion,
  cssToPhysicalPoint,
  cssToPhysicalRegion,
  dragIntent,
  hintCorner,
  monitorAt,
  moveRegion,
  physicalToCssRegion,
  placeActionBar,
  regionFromPoints,
  resizeRegion,
  resumeSelectionDrag,
  type SelectionDrag,
  type Handle,
  type Point,
} from "./selection";
import type { Region, SelectionContext } from "./types";

type Drag =
  | { kind: "new"; anchor: Point }
  | { kind: "move"; start: Point; origin: Region }
  | { kind: "resize"; handle: Handle; start: Point; origin: Region }
  | null;

const HANDLE_CURSOR: Record<Handle, string> = {
  nw: "nwse-resize",
  n: "ns-resize",
  ne: "nesw-resize",
  e: "ew-resize",
  se: "nwse-resize",
  s: "ns-resize",
  sw: "nesw-resize",
  w: "ew-resize",
};

/**
 * 定位缩放手柄
 */
const HANDLE_STYLE: Record<Handle, { left: string; top: string }> = {
  nw: { left: "0%", top: "0%" },
  n: { left: "50%", top: "0%" },
  ne: { left: "100%", top: "0%" },
  e: { left: "100%", top: "50%" },
  se: { left: "100%", top: "100%" },
  s: { left: "50%", top: "100%" },
  sw: { left: "0%", top: "100%" },
  w: { left: "0%", top: "50%" },
};

export default function Selector() {
  const bridge = useRef(getBridge()).current;
  const [context, setContext] = useState<SelectionContext | null>(null);
  const [cssRegion, setCssRegion] = useState<Region | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [activeMonitor, setActiveMonitor] = useState<number | null>(null);
  const [barSize, setBarSize] = useState({ width: 340, height: 52 });
  const drag = useRef<Drag>(null);
  const spaceHeld = useRef(false);
  const spaceDrag = useRef<{ original: SelectionDrag; region: Region } | null>(null);
  const pointer = useRef<Point>({ x: 0, y: 0 });
  const regionRef = useRef(cssRegion);
  regionRef.current = cssRegion;
  const barRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const ctx = await bridge.getSelectionContext();
        if (cancelled) return;
        setContext(ctx);
        if (ctx.region) setCssRegion(physicalToCssRegion(ctx.bounds, ctx.scaleFactor, ctx.region));
      } catch (err) {
        if (!cancelled) setError(`无法读取屏幕信息：${String(err)}`);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [bridge]);

  // 提示条跟随鼠标所在显示器
  useEffect(() => {
    if (!context) return;
    let cancelled = false;
    void cursorPosition()
      .then((position) => {
        if (cancelled) return;
        const found = monitorAt({ x: position.x, y: position.y }, context.monitors);
        setActiveMonitor(found ? context.monitors.indexOf(found) : null);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [context]);

  const cssMonitors = useMemo(
    () =>
      context
        ? context.monitors.map((monitor) => physicalToCssRegion(context.bounds, context.scaleFactor, monitor))
        : [],
    [context],
  );

  const monitorIndexAt = useCallback(
    (point: Point): number | null => {
      if (!context) return null;
      const physical = cssToPhysicalPoint(context.bounds, context.scaleFactor, point);
      const found = monitorAt(physical, context.monitors);
      return found ? context.monitors.indexOf(found) : null;
    },
    [context],
  );

  useEffect(() => {
    if (!context) return;
    const minCss = MIN_SIZE / (context.scaleFactor || 1);
    const boundsOfViewport = (): Region => ({
      x: 0,
      y: 0,
      width: window.innerWidth,
      height: window.innerHeight,
    });

    const onPointerMove = (event: PointerEvent) => {
      const point: Point = { x: event.clientX, y: event.clientY };
      pointer.current = point;
      const index = monitorIndexAt(point);
      setActiveMonitor((current) => (current === index ? current : index));
      const current = drag.current;
      if (!current) return;
      const bounds = boundsOfViewport();
      if (current.kind === "new") {
        setCssRegion(clampRegion(regionFromPoints(current.anchor, point), bounds));
      } else if (current.kind === "move") {
        setCssRegion(
          moveRegion(current.origin, point.x - current.start.x, point.y - current.start.y, bounds),
        );
      } else {
        setCssRegion(
          resizeRegion(
            current.origin,
            current.handle,
            point.x - current.start.x,
            point.y - current.start.y,
            bounds,
            minCss,
          ),
        );
      }
    };

    const onPointerUp = () => {
      const current = drag.current;
      drag.current = null;
      spaceDrag.current = null;
      if (current?.kind === "new") {
        setCssRegion((region) =>
          region && region.width >= minCss && region.height >= minCss ? region : null,
        );
      }
    };

    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
    return () => {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
    };
  }, [context, monitorIndexAt]);

  const confirm = useCallback(async () => {
    if (!context || !cssRegion) return;
    const raw = cssToPhysicalRegion(context.bounds, context.scaleFactor, cssRegion);
    const physical =
      context.moving && context.region
        ? moveRegion(
            { x: raw.x, y: raw.y, width: context.region.width, height: context.region.height },
            0,
            0,
            context.bounds,
          )
        : clampRegion(raw, context.bounds);
    if (physical.width < MIN_SIZE || physical.height < MIN_SIZE) {
      setError("选区太小，至少需要 16 × 16 物理像素");
      return;
    }
    try {
      if (context.moving) await bridge.moveRecordingRegion(physical);
      else await bridge.setRegion(physical);
      await bridge.dismissSelf();
    } catch (err) {
      setError(`${context.moving ? "移动区域" : "确认选区"}失败：${String(err)}`);
    }
  }, [bridge, context, cssRegion]);

  const cancel = useCallback(async () => {
    try {
      await bridge.cancelSelection();
    } catch {
      /* 取消失败仍需关闭窗口 */
    }
    await bridge.dismissSelf();
  }, [bridge]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.target as HTMLElement)?.closest("input,textarea,[contenteditable='true']")) return;
      if (event.code === "Space") {
        event.preventDefault(); if (spaceHeld.current) return; spaceHeld.current = true;
        const region = regionRef.current, current = drag.current;
        if (region && current) { spaceDrag.current = { original: current, region }; drag.current = { kind: "move", start: pointer.current, origin: region }; }
        return;
      }
      if (event.key === "Enter") {
        event.preventDefault();
        void confirm();
      } else if (event.key === "Escape") {
        event.preventDefault();
        void cancel();
      }
    };
    const onKeyUp = (event: KeyboardEvent) => {
      if (event.code !== "Space") return; event.preventDefault(); spaceHeld.current = false;
      const saved = spaceDrag.current, region = regionRef.current;
      if (saved && region && drag.current) drag.current = resumeSelectionDrag(saved.original, { x: region.x - saved.region.x, y: region.y - saved.region.y });
      spaceDrag.current = null;
    };
    const onBlur = () => { spaceHeld.current = false; spaceDrag.current = null; drag.current = null; };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp); window.addEventListener("blur", onBlur);
    return () => { window.removeEventListener("keydown", onKeyDown); window.removeEventListener("keyup", onKeyUp); window.removeEventListener("blur", onBlur); };
  }, [confirm, cancel]);

  const startNew = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    const point: Point = { x: event.clientX, y: event.clientY };
    pointer.current = point;
    setActiveMonitor((current) => {
      const index = monitorIndexAt(point);
      return current === index ? current : index;
    });
    const intent = spaceHeld.current && cssRegion ? "move" : dragIntent(cssRegion, point, context?.moving ?? false);
    if (intent === "move" && cssRegion) {
      drag.current = { kind: "move", start: point, origin: cssRegion };
      return;
    }
    if (intent === "new") {
      drag.current = { kind: "new", anchor: point };
      setCssRegion({ x: point.x, y: point.y, width: 0, height: 0 });
    }
  };

  const startResize = (handle: Handle) => (event: ReactPointerEvent<HTMLDivElement>) => {
    event.stopPropagation();
    if (event.button !== 0 || !cssRegion) return;
    drag.current = {
      kind: "resize",
      handle,
      start: { x: event.clientX, y: event.clientY },
      origin: cssRegion,
    };
  };

  const showRect = cssRegion !== null && cssRegion.width > 0 && cssRegion.height > 0;
  const moving = context?.moving ?? false;
  const viewport = { width: window.innerWidth, height: window.innerHeight };
  const monitor = cssMonitors[activeMonitor ?? 0] ?? { x: 0, y: 0, width: viewport.width, height: viewport.height };
  const hint = hintCorner(monitor, viewport, 16);
  const barPosition =
    showRect && cssRegion ? placeActionBar(cssRegion, barSize, cssMonitors.length > 0 ? cssMonitors : [monitor]) : null;

  // 量取操作条实际尺寸用于停靠定位
  useEffect(() => {
    if (!showRect) return;
    const element = barRef.current;
    if (!element) return;
    const update = () => setBarSize({ width: element.offsetWidth, height: element.offsetHeight });
    update();
    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => observer.disconnect();
  }, [showRect]);

  return (
    <div className="cursor-precise fixed inset-0" onPointerDown={startNew}>
      {showRect && cssRegion ? (
        <div
          className="absolute border border-blue-500"
          style={{
            left: cssRegion.x,
            top: cssRegion.y,
            width: cssRegion.width,
            height: cssRegion.height,
            boxShadow: "0 0 0 9999px rgba(15, 23, 42, 0.55)",
            cursor: moving ? "move" : undefined,
          }}
        >
          {!moving &&
            HANDLES.map((handle) => (
              <div
                key={handle}
                role="presentation"
                aria-label={`调整 ${handle} 方向`}
                onPointerDown={startResize(handle)}
                className="absolute h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-sm border-2 border-white bg-blue-500 shadow-sm"
                style={{ left: HANDLE_STYLE[handle].left, top: HANDLE_STYLE[handle].top, cursor: HANDLE_CURSOR[handle] }}
              />
            ))}
        </div>
      ) : (
        <div className="absolute inset-0 bg-slate-900/55" />
      )}

      <div
        className="pointer-events-none absolute rounded-full border border-white/20 bg-slate-900/80 px-4 py-2 text-sm text-white shadow-sm"
        style={{ left: hint.left, bottom: hint.bottom }}
      >
        <span className="inline-flex items-center gap-2">
          <CursorClick size={16} weight="bold" />
          {moving
            ? "拖动移动录制区域（大小不变） · Enter 确认 · Esc 取消"
            : "拖拽选择录制区域 · 内部移动 · 边角缩放 · Enter 确认 · Esc 取消"}
        </span>
      </div>

      {showRect && cssRegion && barPosition && (
        <div
          ref={barRef}
          className="absolute"
          style={{ left: barPosition.x, top: barPosition.y }}
          onPointerDown={(event) => event.stopPropagation()}
        >
          <div className="flex items-center gap-2 rounded-xl border border-slate-200 bg-white p-2 shadow-sm">
            <span className="px-2 text-xs tabular-nums text-slate-500">
              {Math.round(cssRegion.width)} × {Math.round(cssRegion.height)} px
            </span>
            <button
              type="button"
              onClick={() => void confirm()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-sm font-medium text-white shadow-sm transition-colors duration-150 hover:bg-blue-700"
            >
              <Check size={16} weight="bold" />
              确认
            </button>
            {!moving && (
              <button
                type="button"
                onClick={() => setCssRegion(null)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-sm font-medium text-slate-700 shadow-sm transition-colors duration-150 hover:bg-slate-50"
              >
                重选
              </button>
            )}
            <button
              type="button"
              onClick={() => void cancel()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-sm font-medium text-slate-700 shadow-sm transition-colors duration-150 hover:bg-slate-50"
            >
              <X size={16} weight="bold" />
              取消
            </button>
          </div>
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="absolute flex -translate-x-1/2 items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-4 py-2 text-sm text-red-700 shadow-sm"
          style={{ left: monitor.x + monitor.width / 2, bottom: hint.bottom }}
        >
          <WarningCircle size={16} weight="bold" />
          {error}
        </div>
      )}
    </div>
  );
}
