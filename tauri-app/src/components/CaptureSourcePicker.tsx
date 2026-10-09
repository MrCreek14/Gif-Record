import { Crop, AppWindow, Monitor, ArrowsClockwise } from "@phosphor-icons/react";
import type { CaptureSources, CaptureTarget } from "../types";
import { cx } from "./ui";

export function CaptureSourcePicker({ target, sources, busy, mode, onModeChange, onChange, onRefresh }: {
  target: CaptureTarget; sources: CaptureSources; busy: boolean; mode: CaptureTarget["kind"];
  onModeChange: (mode: CaptureTarget["kind"]) => void; onChange: (target: CaptureTarget) => Promise<void>; onRefresh: () => Promise<void>;
}) {
  const choices = [{ kind: "region", label: "区域选框", Icon: Crop }, { kind: "window", label: "应用窗口", Icon: AppWindow }, { kind: "display", label: "全屏幕", Icon: Monitor }] as const;
  const switchMode = (kind: CaptureTarget["kind"]) => {
    onModeChange(kind);
    if (kind === "region") void onChange({ kind });
    else if (kind === "window" && sources.windows[0]) void onChange({ kind, handle: sources.windows[0].handle, processId: sources.windows[0].processId });
    else if (kind === "display") { const display = sources.displays.find(item => item.current) ?? sources.displays[0]; if (display) void onChange({ kind, id: display.id }); }
  };
  return <div>
    <div
      role="group"
      aria-label="录制来源"
      className="grid grid-cols-3 gap-1 rounded-lg bg-slate-100 p-1">
      {choices.map(({ kind, label, Icon }) => <button
        key={kind}
        disabled={busy}
        aria-pressed={mode === kind}
        onClick={() => switchMode(kind)}
        className={cx("flex items-center justify-center gap-1.5 rounded-lg px-1 py-2 text-xs font-medium transition-colors duration-150", mode === kind ? "bg-white text-blue-600 shadow-sm" : "text-slate-600 hover:bg-slate-200")}>
        <Icon size={16} />{label}</button>)}
    </div>
    {mode !== "region" && <div className="mt-3 flex items-center gap-2">
      <select
        aria-label={mode === "window" ? "选择应用窗口" : "选择显示器"}
        disabled={busy}
        value={mode === "window" && target.kind === "window" ? String(target.handle) : mode === "display" && target.kind === "display" ? target.id : ""}
        onChange={event => {
          if (mode === "window") { const window = sources.windows.find(item => String(item.handle) === event.target.value); if (window) void onChange({ kind: "window", handle: window.handle, processId: window.processId }); }
          else void onChange({ kind: "display", id: event.target.value });
        }}
        className="h-9 min-w-0 flex-1 rounded-lg border border-slate-200 bg-white px-2 text-xs text-slate-700">
        <option value="" disabled>{mode === "window" ? "选择可见应用窗口" : "选择一块显示器"}</option>
        {mode === "window" ? sources.windows.map(window => <option key={window.handle} value={window.handle}>{window.title}</option>) : sources.displays.map(display => <option key={display.id} value={display.id}>{display.name} · {display.region.width} × {display.region.height}{display.current ? " · 当前" : ""}</option>)}
      </select>
      <button
        aria-label="刷新来源"
        title="刷新来源"
        disabled={busy}
        onClick={() => void onRefresh()}
        className="secondary-button h-9 w-9 shrink-0 !p-0">
        <ArrowsClockwise size={16} />
      </button>
    </div>}
    {mode === "window" && <p className="mt-2 text-xs leading-5 text-slate-500">{sources.windows.length ? "录制可见屏幕内容，其他窗口遮挡会影响画面。" : "暂无可录制窗口。请打开应用后刷新列表。"}</p>}
  </div>;
}
