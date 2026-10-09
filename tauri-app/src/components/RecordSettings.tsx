import { ClockCounterClockwise, Crop, Pause, Play, Record, Stop, ArrowsOutCardinal } from "@phosphor-icons/react";
import type { AppSnapshot, CaptureSources, CaptureTarget, RecordingOptions } from "../types";
import type { ControlState } from "../state";
import { estimateOutputSize, formatAspectRatio, FPS_PRESETS } from "../recording";
import { formatDuration } from "../format";
import { CaptureSourcePicker } from "./CaptureSourcePicker";
import { Panel, cx } from "./ui";

export function RecordSettings({ snapshot, controls, sources, mode, onModeChange, busy, onTargetChange, onRefresh, onOptionsChange, onSelectRegion, onStart, onUseLastRegion, onPause, onResume, onStop, onCancel, onMove }: {
  snapshot: AppSnapshot; controls: ControlState; sources: CaptureSources; mode: CaptureTarget["kind"]; onModeChange: (mode: CaptureTarget["kind"]) => void; busy: boolean;
  onTargetChange: (target: CaptureTarget) => Promise<void>; onRefresh: () => Promise<void>; onOptionsChange: (options: RecordingOptions) => Promise<void>;
  onSelectRegion: () => void; onStart: () => void; onUseLastRegion: () => void; onPause: () => void; onResume: () => void; onStop: () => void; onCancel: () => void; onMove: () => void;
}) {
  const active = snapshot.status === "recording" || snapshot.status === "paused";
  const locked = active || controls.locked || busy;
  const region = mode === snapshot.captureTarget.kind ? snapshot.region : null;
  const options = snapshot.recordingOptions;
  const output = region ? snapshot.outputSize ?? estimateOutputSize(region, options.maxDimension) : null;
  return <Panel
    title="录制工作台"
    action={<span className="text-xs text-slate-500">{locked ? "参数已锁定" : "准备你的录制"}</span>}
    bodyClassName="!p-0 flex min-h-0 flex-col">
    <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto p-4">
      <CaptureSourcePicker
        target={snapshot.captureTarget}
        mode={mode}
        onModeChange={onModeChange}
        sources={sources}
        busy={locked}
        onChange={onTargetChange}
        onRefresh={onRefresh} />
      <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="flex items-center gap-2 text-xs font-medium">
            <span className={cx("h-2 w-2 rounded-full", region ? "bg-blue-600" : "bg-slate-400")} />{region ? "录制范围已就绪" : "等待选择录制范围"}</span>{region && <span className="rounded-lg bg-white px-2 py-1 text-xs text-slate-600">{formatAspectRatio(region)}</span>}</div>
        {region ? <>
          <p className="mt-3 text-lg font-semibold tabular-nums tracking-tight text-slate-900">{region.width} × {region.height}<span className="ml-2 text-xs font-normal text-slate-500">物理像素</span>
          </p>
          <p className="mt-1 text-xs leading-5 text-slate-500">GIF 输出 {output?.width} × {output?.height}{mode === "window" ? " · 随窗口移动" : mode === "display" ? " · 包含任务栏" : ""}</p>
        </> : <p className="mt-3 text-xs leading-6 text-slate-500">{mode === "region" ? "拖选屏幕上的内容，确认后即可开始录制。" : "从上方列表选择录制目标。"}</p>}
        {mode === "region" && <>
          <div className="mt-4 flex flex-wrap gap-2">
            <button
              className="secondary-button"
              disabled={locked}
              onClick={onSelectRegion}>
              <Crop size={15} />{region ? "重新框选" : "选择区域"}</button>
            <button
              className="secondary-button"
              disabled={locked || !snapshot.lastRegion}
              onClick={onUseLastRegion}>
              <ClockCounterClockwise size={15} />使用上次区域</button>
          </div>
          <p className="mt-3 text-xs leading-5 text-slate-500">按住 Space 拖动选框，Enter 确认，Esc 取消。</p>
        </>}
      </div>
      <div>
        <label htmlFor="output-size" className="mb-2 block text-xs font-semibold text-slate-700">输出尺寸</label>
        <select
          id="output-size"
          value={options.maxDimension}
          disabled={locked}
          onChange={event => void onOptionsChange({ ...options, maxDimension: Number(event.target.value) })}
          className="app-select w-full">
          <option value={0}>原始尺寸</option>
          <option value={1920}>最长边 1920 像素</option>
          <option value={1280}>最长边 1280 像素</option>
          <option value={960}>最长边 960 像素</option>
        </select>
        <p className="mt-2 text-xs leading-5 text-slate-500">原始尺寸保留画面细节；缩小尺寸可减少文件大小和编码耗时。</p>
      </div>
      <div>
        <div className="mb-2 flex items-center justify-between gap-2 text-xs">
          <span className="font-semibold text-slate-700">录制帧率 (FPS)</span>
          <span className="text-slate-500">录制中不可调整</span>
        </div>
        <div
          className="grid grid-cols-4 gap-2"
          role="group"
          aria-label="录制帧率">{FPS_PRESETS.map((fps, index) => <button
            key={fps}
            aria-pressed={options.fps === fps}
            disabled={locked}
            onClick={() => void onOptionsChange({ ...options, fps })}
            className={cx("rounded-lg border py-2.5 text-center transition-colors duration-150", options.fps === fps ? "border-blue-600 bg-blue-50 text-blue-700 shadow-sm" : "border-slate-200 bg-white text-slate-700 hover:border-slate-300")}>
            <span className="block text-sm font-semibold tabular-nums">{fps}</span>
            <span className="mt-1 block text-xs">{["轻巧", "标准", "流畅", "高帧率"][index]}</span>
          </button>)}</div>
      </div>
      <div>
        <div className="grid grid-cols-2 gap-2">{[{ key: "recordCursor", label: "录制鼠标指针" }, { key: "optimizeColors", label: "改善渐变色彩" }].map(item => <label key={item.key} className="flex cursor-pointer items-center gap-2 rounded-lg border border-slate-200 px-2.5 py-2.5 text-xs text-slate-700">
          <input
            type="checkbox"
            disabled={locked}
            checked={options[item.key as keyof Pick<RecordingOptions, "recordCursor" | "optimizeColors">]}
            onChange={event => void onOptionsChange({ ...options, [item.key]: event.target.checked })}
            className="h-4 w-4 accent-blue-600" />{item.label}</label>)}</div>
        <p className="mt-2 text-xs leading-5 text-slate-500">按画面生成色表。渐变优化会增加少量颗粒，可能增加编码耗时和文件大小。</p>
      </div>
      {active && <div className="grid grid-cols-3 gap-2 rounded-lg bg-slate-50 p-3 text-center text-xs text-slate-500">
        <span>有效时长<strong className="mt-1 block text-sm text-slate-800">{formatDuration(snapshot.elapsedMs)}</strong>
        </span>
        <span>已采集帧<strong className="mt-1 block text-sm text-slate-800">{snapshot.frames}</strong>
        </span>
        <span>丢帧<strong className="mt-1 block text-sm text-slate-800">{snapshot.droppedFrames}</strong>
        </span>
      </div>}
    </div>
    <div className="shrink-0 border-t border-slate-100 p-4">
      {snapshot.countdown !== null ? <button
        disabled={busy}
        onClick={onCancel}
        className="secondary-button w-full !py-3">{snapshot.countdown} 秒后开始 · 取消录制</button> : active ? <div className="flex gap-2">{controls.canPause ? <button
          disabled={busy}
          onClick={onPause}
          className="secondary-button flex-1">
          <Pause size={17} weight="fill" />暂停</button> : <button
            disabled={busy}
            onClick={onResume}
            className="primary-button flex-1">
          <Play size={17} weight="fill" />继续</button>}{snapshot.status === "paused" && mode === "region" && <button
            disabled={busy}
            onClick={onMove}
            aria-label="移动录制区域"
            className="secondary-button">
            <ArrowsOutCardinal size={18} />
          </button>}<button
            disabled={busy}
            onClick={onStop}
            className="secondary-button flex-1 !text-red-700">
            <Stop size={17} weight="fill" />停止保存</button>
        </div> : <button
          disabled={busy || !controls.canStart || (mode !== "region" && !region)}
          onClick={onStart}
          className="primary-button w-full !py-3 !text-sm">
        <Record size={18} weight="fill" />{snapshot.status === "saving" ? "正在保存 GIF…" : "开始录制"}<span className="text-xs opacity-90">Ctrl+Shift+F9</span>
      </button>}
    </div>
  </Panel>;
}
