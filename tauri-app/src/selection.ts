import type { Region } from "./types";

/**
 * 最小选区
 */
export const MIN_SIZE = 16;

export interface Point {
  x: number;
  y: number;
}

export type Handle = "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w";
export type SelectionDrag = { kind: "new"; anchor: Point } | { kind: "move"; start: Point; origin: Region } | { kind: "resize"; handle: Handle; start: Point; origin: Region };
/**
 * 恢复拖选
 */
export function resumeSelectionDrag(drag: SelectionDrag, delta: Point): SelectionDrag {
  if (drag.kind === "new") return { ...drag, anchor: { x: drag.anchor.x + delta.x, y: drag.anchor.y + delta.y } };
  return { ...drag, start: { x: drag.start.x + delta.x, y: drag.start.y + delta.y }, origin: { ...drag.origin, x: drag.origin.x + delta.x, y: drag.origin.y + delta.y } };
}

export const HANDLES: readonly Handle[] = ["nw", "n", "ne", "e", "se", "s", "sw", "w"];

function clamp(value: number, min: number, max: number): number {
  if (max < min) return min;
  return Math.min(Math.max(value, min), max);
}

/**
 * 规范矩形
 */
export function normalizeRegion(region: Region): Region {
  const x = region.width < 0 ? region.x + region.width : region.x;
  const y = region.height < 0 ? region.y + region.height : region.y;
  return { x, y, width: Math.abs(region.width), height: Math.abs(region.height) };
}

/**
 * 创建选区
 */
export function regionFromPoints(anchor: Point, current: Point): Region {
  return normalizeRegion({
    x: anchor.x,
    y: anchor.y,
    width: current.x - anchor.x,
    height: current.y - anchor.y,
  });
}

/**
 * 限制选区
 */
export function clampRegion(region: Region, bounds: Region): Region {
  const left = clamp(region.x, bounds.x, bounds.x + bounds.width);
  const top = clamp(region.y, bounds.y, bounds.y + bounds.height);
  const right = clamp(region.x + region.width, bounds.x, bounds.x + bounds.width);
  const bottom = clamp(region.y + region.height, bounds.y, bounds.y + bounds.height);
  return { x: left, y: top, width: Math.max(0, right - left), height: Math.max(0, bottom - top) };
}

/**
 * 移动选区
 */
export function moveRegion(region: Region, dx: number, dy: number, bounds: Region): Region {
  const maxX = Math.max(bounds.x, bounds.x + bounds.width - region.width);
  const maxY = Math.max(bounds.y, bounds.y + bounds.height - region.height);
  return {
    ...region,
    x: clamp(region.x + dx, bounds.x, maxX),
    y: clamp(region.y + dy, bounds.y, maxY),
  };
}

/**
 * 缩放选区
 */
export function resizeRegion(
  region: Region,
  handle: Handle,
  dx: number,
  dy: number,
  bounds: Region,
  min: number = MIN_SIZE,
): Region {
  const bLeft = bounds.x;
  const bTop = bounds.y;
  const bRight = bounds.x + bounds.width;
  const bBottom = bounds.y + bounds.height;

  let left = region.x;
  let top = region.y;
  let right = region.x + region.width;
  let bottom = region.y + region.height;

  if (handle.includes("w")) left = clamp(left + dx, bLeft, bRight);
  if (handle.includes("e")) right = clamp(right + dx, bLeft, bRight);
  if (handle.includes("n")) top = clamp(top + dy, bTop, bBottom);
  if (handle.includes("s")) bottom = clamp(bottom + dy, bTop, bBottom);

  if (right - left < min) {
    if (handle.includes("w")) left = right - min;
    else right = left + min;
  }
  if (bottom - top < min) {
    if (handle.includes("n")) top = bottom - min;
    else bottom = top + min;
  }

  left = clamp(left, bLeft, bRight - min);
  right = clamp(right, bLeft + min, bRight);
  top = clamp(top, bTop, bBottom - min);
  bottom = clamp(bottom, bTop + min, bBottom);

  return { x: left, y: top, width: right - left, height: bottom - top };
}

/**
 * 转换物理坐标
 */
export function cssToPhysicalPoint(bounds: Region, scaleFactor: number, point: Point): Point {
  const s = scaleFactor || 1;
  return {
    x: Math.round(bounds.x + point.x * s),
    y: Math.round(bounds.y + point.y * s),
  };
}

/**
 * 转换物理选区
 */
export function cssToPhysicalRegion(bounds: Region, scaleFactor: number, region: Region): Region {
  const s = scaleFactor || 1;
  return {
    x: Math.round(bounds.x + region.x * s),
    y: Math.round(bounds.y + region.y * s),
    width: Math.round(region.width * s),
    height: Math.round(region.height * s),
  };
}

/**
 * 转换逻辑选区
 */
export function physicalToCssRegion(bounds: Region, scaleFactor: number, region: Region): Region {
  const s = scaleFactor || 1;
  return {
    x: (region.x - bounds.x) / s,
    y: (region.y - bounds.y) / s,
    width: region.width / s,
    height: region.height / s,
  };
}

/**
 * 查找包含物理点的显示器
 */
export function monitorAt(point: Point, monitors: Region[]): Region | null {
  for (const monitor of monitors) {
    if (
      point.x >= monitor.x &&
      point.x < monitor.x + monitor.width &&
      point.y >= monitor.y &&
      point.y < monitor.y + monitor.height
    ) {
      return monitor;
    }
  }
  return null;
}

/**
 * 提示条贴目标显示器左下角的锚点
 */
export function hintCorner(
  monitor: Region,
  viewport: { width: number; height: number },
  margin: number,
): { left: number; bottom: number } {
  return {
    left: monitor.x + margin,
    bottom: Math.max(0, viewport.height - (monitor.y + monitor.height) + margin),
  };
}

const PLACEMENT_MARGIN = 8;
const PLACEMENT_GAP = 8;
const INSIDE_GAP = 12;

function overlapArea(region: Region, other: Region): number {
  const width = Math.min(region.x + region.width, other.x + other.width) - Math.max(region.x, other.x);
  const height = Math.min(region.y + region.height, other.y + other.height) - Math.max(region.y, other.y);
  return Math.max(0, width) * Math.max(0, height);
}

function monitorForRegion(region: Region, monitors: Region[]): Region {
  const center = { x: region.x + region.width / 2, y: region.y + region.height / 2 };
  const direct = monitorAt(center, monitors);
  if (direct) return direct;
  let best: Region | null = null;
  let bestArea = 0;
  for (const monitor of monitors) {
    const area = overlapArea(region, monitor);
    if (area > bestArea) {
      best = monitor;
      bestArea = area;
    }
  }
  return best ?? region;
}

function overlapsBox(point: Point, size: { width: number; height: number }, region: Region): boolean {
  return (
    point.x < region.x + region.width &&
    point.x + size.width > region.x &&
    point.y < region.y + region.height &&
    point.y + size.height > region.y
  );
}

/**
 * 判断点是否在选区内（含边界）
 */
export function pointInside(region: Region, point: Point): boolean {
  return (
    point.x >= region.x &&
    point.x <= region.x + region.width &&
    point.y >= region.y &&
    point.y <= region.y + region.height
  );
}

export type DragIntent = "move" | "new" | null;

/**
 * 按下时的拖拽意图：无选区框选、选区内移动、移动模式外忽略
 */
export function dragIntent(region: Region | null, point: Point, moving: boolean): DragIntent {
  if (region === null) return moving ? null : "new";
  if (pointInside(region, point)) return "move";
  return moving ? null : "new";
}

/**
 * 将操作条放到选区附近，始终留在选区所在屏幕内
 */
export function placeActionBar(
  region: Region,
  size: { width: number; height: number },
  monitors: Region[],
): Point {
  const monitor = monitorForRegion(region, monitors);
  const maxX = monitor.x + monitor.width - PLACEMENT_MARGIN - size.width;
  const maxY = monitor.y + monitor.height - PLACEMENT_MARGIN - size.height;
  const centeredX = clamp(region.x + (region.width - size.width) / 2, monitor.x + PLACEMENT_MARGIN, Math.max(monitor.x + PLACEMENT_MARGIN, maxX));

  const below: Point = { x: centeredX, y: region.y + region.height + PLACEMENT_GAP };
  if (below.y + size.height <= monitor.y + monitor.height - PLACEMENT_MARGIN && !overlapsBox(below, size, region)) {
    return below;
  }
  const above: Point = { x: centeredX, y: region.y - size.height - PLACEMENT_GAP };
  if (above.y >= monitor.y + PLACEMENT_MARGIN && !overlapsBox(above, size, region)) {
    return above;
  }
  const insideY = clamp(
    region.y + region.height - size.height - INSIDE_GAP,
    monitor.y + PLACEMENT_MARGIN,
    Math.max(monitor.y + PLACEMENT_MARGIN, maxY),
  );
  return { x: centeredX, y: insideY };
}
