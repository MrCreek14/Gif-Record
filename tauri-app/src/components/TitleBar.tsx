import { useEffect, useState } from "react";
import { GearSix, Info } from "@phosphor-icons/react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { isTauriRuntime } from "../bridge";
import type { AppSnapshot } from "../types";
import { StatusPill, cx } from "./ui";

type ResizeDirection = "East" | "North" | "NorthEast" | "NorthWest" | "South" | "SouthEast" | "SouthWest" | "West";

/**
 * 自绘窗口按钮拖拽缩放区
 */
const RESIZE_AREAS: ReadonlyArray<{ direction: ResizeDirection; className: string; cursor: string }> = [
  { direction: "North", className: "left-3 right-3 top-0 h-1", cursor: "ns-resize" },
  { direction: "South", className: "bottom-0 left-3 right-3 h-1", cursor: "ns-resize" },
  { direction: "West", className: "bottom-3 left-0 top-3 w-1", cursor: "ew-resize" },
  { direction: "East", className: "bottom-3 right-0 top-3 w-1", cursor: "ew-resize" },
  { direction: "NorthWest", className: "left-0 top-0 h-3 w-3", cursor: "nwse-resize" },
  { direction: "NorthEast", className: "right-0 top-0 h-3 w-3", cursor: "nesw-resize" },
  { direction: "SouthWest", className: "bottom-0 left-0 h-3 w-3", cursor: "nesw-resize" },
  { direction: "SouthEast", className: "bottom-0 right-0 h-3 w-3", cursor: "nwse-resize" },
];

export function TitleBar({
  snapshot,
  isPreview,
  onSettings,
  onMinimize,
  onClose,
}: {
  snapshot: AppSnapshot | null;
  isPreview: boolean;
  onSettings: () => void;
  onMinimize: () => void;
  onClose: () => void;
}) {
  const runtime = isTauriRuntime();
  const [maximized, setMaximized] = useState(false);

  useEffect(() => {
    if (!runtime) return;
    let cancelled = false;
    let unlisten: (() => void) | undefined;
    const current = getCurrentWindow();
    const sync = () => {
      void current.isMaximized().then((value) => {
        if (!cancelled) setMaximized(value);
      });
    };
    sync();
    void current.onResized(sync).then((stop) => {
      if (cancelled) stop();
      else unlisten = stop;
    });
    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, [runtime]);

  const toggleMaximize = () => {
    if (runtime) void getCurrentWindow().toggleMaximize();
  };

  const showActiveStatus =
    snapshot !== null &&
    (snapshot.countdown !== null ||
      snapshot.pendingStart ||
      snapshot.status === "recording" ||
      snapshot.status === "paused" ||
      snapshot.status === "saving" ||
      snapshot.status === "error");

  return (
    <header className="titlebar">
      <div data-tauri-drag-region className="app-brand h-full min-w-0 flex-1">
        <span data-tauri-drag-region className="app-icon" aria-hidden />
        <h1 data-tauri-drag-region className="truncate text-[12px] font-medium text-[var(--text-primary)]">
          GIF录制
        </h1>
        {isPreview && <span className="preview-label-small text-[11px] text-[var(--text-tertiary)]">预览</span>}
      </div>

      {showActiveStatus && snapshot && (
        <div className="pointer-events-none absolute left-1/2 -translate-x-1/2">
          {snapshot.countdown !== null ? (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-[#C7D5F6] bg-[#ECF1FD] px-2.5 py-0.5 text-[11px] font-medium text-[#2E5BD8] tabular-nums">
              {snapshot.countdown} 秒后开始
            </span>
          ) : snapshot.pendingStart ? (
            <span className="text-[11px] text-[var(--text-tertiary)]">正在选择区域</span>
          ) : (
            <StatusPill status={snapshot.status} />
          )}
        </div>
      )}

      <div className="title-actions">
        {isPreview && (
          <span
            className="preview-label mr-2 inline-flex items-center gap-1 rounded-full border border-[#E9D7B2] bg-[#FCF7EC] px-2 py-0.5 text-[11px] font-medium text-[#B7791F]"
            title="浏览器界面预览，数据为模拟，不代表真实录制"
          >
            <Info size={12} weight="bold" />
            界面预览
          </span>
        )}

        <button
          type="button"
          aria-label="设置"
          title="设置"
          onClick={onSettings}
          disabled={!snapshot}
          className="icon-btn"
        >
          <GearSix size={16} />
        </button>

        <div className="win-controls">
          <button
            type="button"
            aria-label="最小化"
            title="最小化"
            onClick={onMinimize}
            className="win-btn"
          >
            <svg viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1" aria-hidden>
              <path d="M0 5h10" />
            </svg>
          </button>
          <button
            type="button"
            aria-label={maximized ? "还原" : "最大化"}
            title={maximized ? "还原" : "最大化"}
            onClick={toggleMaximize}
            className="win-btn"
          >
            {maximized ? (
              <svg viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1" aria-hidden>
                <rect x=".5" y="2.5" width="7" height="7" rx="0.8" />
                <path d="M2.5 2.5V1.3c0-.44.36-.8.8-.8h5.4c.44 0 .8.36.8.8v5.4c0 .44-.36.8-.8.8H7.5" />
              </svg>
            ) : (
              <svg viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1" aria-hidden>
                <rect x=".5" y=".5" width="9" height="9" rx="1" />
              </svg>
            )}
          </button>
          <button
            type="button"
            aria-label="关闭"
            title="关闭"
            onClick={onClose}
            className="win-btn close"
          >
            <svg viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1" aria-hidden>
              <path d="M.5.5l9 9M9.5.5l-9 9" />
            </svg>
          </button>
        </div>
      </div>

      {runtime &&
        !maximized &&
        RESIZE_AREAS.map((area) => (
          <div
            key={area.direction}
            role="presentation"
            aria-hidden
            onMouseDown={(event) => {
              if (event.button === 0) void getCurrentWindow().startResizeDragging(area.direction);
            }}
            className={cx("fixed z-[100]", area.className)}
            style={{ cursor: area.cursor }}
          />
        ))}
    </header>
  );
}
