export type TooltipPlacement = "top" | "bottom";

/**
 * 决定提示窗朝上还是朝下：优先放下方，空间不够则翻到上方，
 * 上下都不够时选空间更大的一侧，避免被可滚动容器裁切。
 */
export function tooltipPlacement(
  anchor: { top: number; bottom: number },
  bounds: { top: number; bottom: number },
  height: number,
  gap = 8,
): TooltipPlacement {
  const below = bounds.bottom - anchor.bottom;
  const above = anchor.top - bounds.top;
  const need = height + gap;
  if (below >= need) return "bottom";
  if (above >= need) return "top";
  return above > below ? "top" : "bottom";
}
