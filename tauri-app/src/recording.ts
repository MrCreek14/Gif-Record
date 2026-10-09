import type { OutputSize, Region } from "./types";
export const FPS_PRESETS = [10, 15, 24, 30] as const;
/**
 * 输出尺寸
 */
export function estimateOutputSize(region: Region, maxDimension = 0): OutputSize {
  const scale = maxDimension > 0 ? Math.min(1, maxDimension / Math.max(region.width, region.height)) : 1;
  return { width: Math.max(1, Math.floor(region.width * scale)), height: Math.max(1, Math.floor(region.height * scale)) };
}
/**
 * 画面比例
 */
export function formatAspectRatio(region: Region): string {
  let a = region.width, b = region.height;
  while (b) [a, b] = [b, a % b];
  return `${region.width / a}:${region.height / a}`;
}
/**
 * 记录总大小
 */
export function historyBytes(entries: ReadonlyArray<{ bytes: number }>): number { return entries.reduce((sum, entry) => sum + entry.bytes, 0); }
