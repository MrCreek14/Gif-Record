import type { TrimFrame, TrimGroup } from "./types";

export const TRIM_BATCH_SIZE = 32;

/**
 * 范围选择
 */
export function selectFrameRange(selected: ReadonlySet<number>, excluded: ReadonlySet<number>, start: number, end: number, invert: boolean): Set<number> {
  const next = new Set([...selected].filter((index) => !excluded.has(index)));
  for (let index = start; index < end; index++) {
    if (excluded.has(index)) continue;
    if (invert && next.has(index)) next.delete(index);
    else next.add(index);
  }
  return next;
}

/**
 * 半秒时间组
 */
export function groupTrimFrames(frames: TrimFrame[]): TrimGroup[] {
  const groups: TrimGroup[] = [];
  for (const frame of frames) {
    const bucket = Math.floor(frame.timeMs / 500);
    const previous = groups[groups.length - 1];
    const endMs = frame.timeMs + (frame.delayCs < 2 ? 100 : frame.delayCs * 10);
    if (previous && Math.floor(previous.startMs / 500) === bucket) {
      previous.end = frame.index + 1;
      previous.endMs = endMs;
    } else groups.push({ start: frame.index, end: frame.index + 1, startMs: frame.timeMs, endMs });
  }
  return groups;
}

/**
 * 当前时间组
 */
export function groupForFrame(groups: TrimGroup[], index: number): number {
  return groups.findIndex((group) => index >= group.start && index < group.end);
}

/**
 * 秒数标签
 */
export function trimTimeLabel(timeMs: number): string {
  return `${(timeMs / 1000).toFixed(2).replace(/0$/, "")}s`;
}

/**
 * 可见帧范围
 */
export function visibleFrameRange(frameCount: number, tileWidth: number, scrollLeft: number, viewportWidth: number): { start: number; end: number } {
  const stride = tileWidth + 8;
  return {
    start: Math.max(0, Math.floor(scrollLeft / stride) - 6),
    end: Math.min(frameCount, Math.ceil((scrollLeft + viewportWidth) / stride) + 6),
  };
}

/**
 * 胶片短地址
 */
export function thumbnailObjectUrl(dataUrl: string): string {
  const raw = atob(dataUrl.slice(dataUrl.indexOf(",") + 1));
  const bytes = Uint8Array.from(raw, (char) => char.charCodeAt(0));
  return URL.createObjectURL(new Blob([bytes], { type: "image/png" }));
}

/**
 * 由"排除集合"得到升序的保留帧序号
 */
export function keepFromExcluded(frameCount: number, excluded: ReadonlySet<number>): number[] {
  const keep: number[] = [];
  for (let i = 0; i < frameCount; i++) if (!excluded.has(i)) keep.push(i);
  return keep;
}

/**
 * 选择区间（含两端），与方向无关
 */
export function rangeSelect(anchor: number, target: number): number[] {
  const [from, to] = anchor <= target ? [anchor, target] : [target, anchor];
  const out: number[] = [];
  for (let i = from; i <= to; i++) out.push(i);
  return out;
}

export function clampIndex(index: number, frameCount: number): number {
  if (frameCount <= 0) return 0;
  return Math.max(0, Math.min(frameCount - 1, index));
}

export function stepIndex(current: number, delta: number, frameCount: number): number {
  return clampIndex(current + delta, frameCount);
}

/**
 * 切换某帧在集合中的存在性，返回新集合
 */
export function toggleSelection(set: Set<number>, index: number): Set<number> {
  const next = new Set(set);
  if (next.has(index)) next.delete(index); else next.add(index);
  return next;
}

/**
 * 保留帧总时长（ms）；delayCs < 2 时按 100ms 计（与浏览器钳制一致）
 */
export function totalDurationMs(frames: TrimFrame[], keep: number[]): number {
  let total = 0;
  for (const i of keep) {
    const d = frames[i]?.delayCs ?? 0;
    total += d < 2 ? 100 : d * 10;
  }
  return total;
}
