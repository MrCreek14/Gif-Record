import { useEffect, useState } from "react";
import { CopySimple, FilmStrip, GearSix, Info, Minus, Square, X } from "@phosphor-icons/react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { isTauriRuntime } from "../bridge";
import type { AppSnapshot } from "../types";
import { StatusPill, cx } from "./ui";

type ResizeDirection = "East" | "North" | "NorthEast" | "NorthWest" | "South" | "SouthEast" | "SouthWest" | "West";

/**
 * 自绘窗口按钮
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

export function TitleBar({ snapshot, isPreview, onSettings, onMinimize, onClose }: { snapshot: AppSnapshot | null; isPreview: boolean; onSettings: () => void; onMinimize: () => void; onClose: () => void }) {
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

  return (
    <header className="relative flex h-12 shrink-0 items-center border-b border-slate-200 bg-white pl-3">
      <div data-tauri-drag-region className="flex h-full min-w-0 flex-1 items-center gap-2.5 select-none">
        <div data-tauri-drag-region className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-blue-600 text-white">
          <FilmStrip size={18} weight="fill" />
        </div>
        <h1 data-tauri-drag-region className="truncate text-sm font-semibold tracking-tight text-slate-900">GIF录制</h1>
        {isPreview && <span className="preview-label-small text-xs text-slate-500">预览</span>}
      </div>

      <div className="pointer-events-none absolute left-1/2 -translate-x-1/2">{snapshot && (snapshot.countdown !== null ? <span className="rounded-lg border border-blue-200 bg-blue-50 px-3 py-1.5 text-xs text-blue-700">{snapshot.countdown} 秒后开始</span> : snapshot.pendingStart ? <span className="text-xs text-slate-500">正在选择区域</span> : <StatusPill status={snapshot.status} />)}</div>
      <div className="flex h-full items-center gap-2 pr-1.5">
        {isPreview && (
          <span
            className="preview-label inline-flex items-center gap-1.5 rounded-full border border-amber-200 bg-amber-50 px-2.5 py-1 text-xs font-medium text-amber-700"
            title="浏览器界面预览，数据为模拟，不代表真实录制"
          >
            <Info size={12} weight="bold" />
            界面预览
          </span>
        )}
        <div className="ml-0.5 flex h-full items-center">
          <button type="button" aria-label="设置" title="设置" onClick={onSettings} disabled={!snapshot}
            className="mr-1 grid h-8 w-10 place-items-center rounded-md text-slate-500 transition-colors duration-150 hover:bg-slate-100 hover:text-slate-800 disabled:opacity-40">
            <GearSix size={18} />
          </button>
          <button
            type="button"
            aria-label="最小化"
            title="最小化"
            onClick={onMinimize}
            className="grid h-8 w-10 place-items-center rounded-md text-slate-500 transition-colors duration-150 hover:bg-slate-100 hover:text-slate-800"
          >
            <Minus size={15} weight="bold" />
          </button>
          <button
            type="button"
            aria-label={maximized ? "还原" : "最大化"}
            title={maximized ? "还原" : "最大化"}
            onClick={toggleMaximize}
            className="grid h-8 w-10 place-items-center rounded-md text-slate-500 transition-colors duration-150 hover:bg-slate-100 hover:text-slate-800"
          >
            {maximized ? <CopySimple size={13} weight="bold" /> : <Square size={12} weight="bold" />}
          </button>
          <button
            type="button"
            aria-label="关闭"
            title="关闭"
            onClick={onClose}
            className="grid h-8 w-10 place-items-center rounded-md text-slate-500 transition-colors duration-150 hover:bg-red-600 hover:text-white"
          >
            <X size={15} weight="bold" />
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
