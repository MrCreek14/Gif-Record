import { createElement } from "react";
import { AppWindow, ArrowsClockwise, Monitor } from "@phosphor-icons/react";
import type { CaptureSources, CaptureTarget } from "../types";
import { cx } from "./ui";

export function CaptureSourcePicker({
  target,
  sources,
  busy,
  mode,
  onModeChange,
  onChange,
  onRefresh,
}: {
  target: CaptureTarget;
  sources: CaptureSources;
  busy: boolean;
  mode: CaptureTarget["kind"];
  onModeChange: (mode: CaptureTarget["kind"]) => void;
  onChange: (target: CaptureTarget) => Promise<void>;
  onRefresh: () => Promise<void>;
}) {
  const choices = [
    { kind: "window", label: "应用窗口", Icon: AppWindow },
    { kind: "display", label: "全屏幕", Icon: Monitor },
  ] as const;

  const switchMode = (kind: CaptureTarget["kind"]) => {
    if (kind === mode) {
      if (target.kind !== "region") void onChange({ kind: "region" });
      else onModeChange("region");
      return;
    }
    if (kind === "window" && sources.windows[0]) {
      void onChange({ kind, handle: sources.windows[0].handle, processId: sources.windows[0].processId });
    } else if (kind === "display") {
      const display = sources.displays.find((item) => item.current) ?? sources.displays[0];
      if (display) void onChange({ kind, id: display.id });
      else onModeChange(kind);
    } else {
      onModeChange(kind);
    }
  };

  const selectedLabel =
    mode === "window" && target.kind === "window"
      ? (() => {
          const win = sources.windows.find((item) => item.handle === target.handle);
          return win ? `${win.title}${win.minimized ? " · 已最小化" : ""}` : undefined;
        })()
      : mode === "display" && target.kind === "display"
        ? (() => {
            const display = sources.displays.find((item) => item.id === target.id);
            return display
              ? `${display.name} · ${display.region.width} × ${display.region.height}${display.current ? " · 当前" : ""}`
              : undefined;
          })()
        : undefined;

  return (
    <section>
      <div className="field-label">
        <span>录制模式</span>
        {busy && <span className="hint">已锁定</span>}
      </div>
      <div role="group" aria-label="录制来源" className="segmented">
        {choices.map(({ kind, label, Icon }) => (
          <button
            key={kind}
            type="button"
            disabled={busy}
            aria-pressed={mode === kind}
            onClick={() => switchMode(kind)}
            className={cx("seg", mode === kind && "is-active")}
          >
            <Icon size={15} />
            <span>{label}</span>
          </button>
        ))}
      </div>

      {mode !== "region" && (
        <div className="mt-2.5 flex items-center gap-1.5">
          <select
            aria-label={mode === "window" ? "选择应用窗口" : "选择显示器"}
            title={selectedLabel}
            disabled={busy}
            value={
              mode === "window" && target.kind === "window"
                ? String(target.handle)
                : mode === "display" && target.kind === "display"
                  ? target.id
                  : ""
            }
            onChange={(event) => {
              if (mode === "window") {
                const win = sources.windows.find((item) => String(item.handle) === event.target.value);
                if (win) void onChange({ kind: "window", handle: win.handle, processId: win.processId });
              } else {
                void onChange({ kind: "display", id: event.target.value });
              }
            }}
            className="app-select app-select-compact app-select-ellipsis min-w-0 flex-1"
          >
            <button type="button" className="app-select-trigger">
              {createElement("selectedcontent")}
              <span className="app-select-chevron" aria-hidden />
            </button>
            <option value="" disabled>
              {mode === "window" ? "选择应用窗口" : "选择一块显示器"}
            </option>
            {mode === "window"
              ? sources.windows.map((win) => (
                  <option key={win.handle} value={win.handle}>
                    {win.title}{win.minimized ? " · 已最小化" : ""}
                  </option>
                ))
              : sources.displays.map((display) => (
                  <option key={display.id} value={display.id}>
                    {display.name} · {display.region.width} × {display.region.height}
                    {display.current ? " · 当前" : ""}
                  </option>
                ))}
          </select>
          <button
            type="button"
            aria-label="刷新来源"
            title="刷新来源"
            disabled={busy}
            onClick={() => void onRefresh()}
            className="btn btn-secondary h-[28px] w-[28px] shrink-0 !p-0"
          >
            <ArrowsClockwise size={14} />
          </button>
        </div>
      )}

      {mode === "window" && !sources.windows.length && (
        <p className="mt-2 text-[11px] leading-4 text-[var(--text-tertiary)]">
          暂无可录制窗口，请打开应用后点击刷新。
        </p>
      )}
    </section>
  );
}
