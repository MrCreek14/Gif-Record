import { ArrowsOutCardinal, ClockCounterClockwise, Crosshair, Pause, Play, Stop } from "@phosphor-icons/react";
import type { AppSnapshot, CaptureSources, CaptureTarget, RecordingOptions } from "../types";
import type { ControlState } from "../state";
import { estimateOutputSize, FPS_PRESETS } from "../recording";
import { formatDuration } from "../format";
import { CaptureSourcePicker } from "./CaptureSourcePicker";
import { Hint, cx } from "./ui";

const FPS_LABELS = ["轻巧", "标准", "流畅", "高帧率"] as const;

export function RecordSettings({
  snapshot,
  controls,
  sources,
  mode,
  onModeChange,
  busy,
  onTargetChange,
  onRefresh,
  onOptionsChange,
  onSelectRegion,
  onStart,
  onUseLastRegion,
  onPause,
  onResume,
  onStop,
  onCancel,
  onMove,
}: {
  snapshot: AppSnapshot;
  controls: ControlState;
  sources: CaptureSources;
  mode: CaptureTarget["kind"];
  onModeChange: (mode: CaptureTarget["kind"]) => void;
  busy: boolean;
  onTargetChange: (target: CaptureTarget) => Promise<void>;
  onRefresh: () => Promise<void>;
  onOptionsChange: (options: RecordingOptions) => Promise<void>;
  onSelectRegion: () => void;
  onStart: () => void;
  onUseLastRegion: () => void;
  onPause: () => void;
  onResume: () => void;
  onStop: () => void;
  onCancel: () => void;
  onMove: () => void;
}) {
  const active = snapshot.status === "recording" || snapshot.status === "paused";
  const locked = active || controls.locked || busy;
  const region = mode === snapshot.captureTarget.kind ? snapshot.region : null;
  const options = snapshot.recordingOptions;
  const output = region ? snapshot.outputSize ?? estimateOutputSize(region, options.maxDimension) : null;

  return (
    <aside className="workbench-sidebar">
      <div className="sidebar-scroll">
        <CaptureSourcePicker
          target={snapshot.captureTarget}
          mode={mode}
          onModeChange={onModeChange}
          sources={sources}
          busy={locked}
          onChange={onTargetChange}
          onRefresh={onRefresh}
        />

        <section>
          <div className="field-label">
            <span>录制帧率</span>
            <span className="hint">FPS</span>
          </div>
          <div className="fps-grid" role="group" aria-label="录制帧率">
            {FPS_PRESETS.map((fps, index) => (
              <button
                key={fps}
                type="button"
                aria-pressed={options.fps === fps}
                disabled={locked}
                onClick={() => void onOptionsChange({ ...options, fps })}
                className={cx("fps", options.fps === fps && "is-selected")}
              >
                <span className="v">{fps}</span>
                <span className="l">{FPS_LABELS[index]}</span>
              </button>
            ))}
          </div>
        </section>

        <section className="options">
          <div className="opt-row">
            <label htmlFor="output-size" className="k">
              <span>输出尺寸</span>
              <Hint label="输出尺寸说明">
                原始尺寸最清晰、文件最大；越往下画面越小、文件越小、编码越快。
              </Hint>
            </label>
            <select
              id="output-size"
              value={options.maxDimension}
              disabled={locked}
              onChange={(event) => void onOptionsChange({ ...options, maxDimension: Number(event.target.value) })}
              className="app-select app-select-compact min-w-[126px]"
            >
              <option value={0}>原始尺寸</option>
              <option value={1920}>1920 像素</option>
              <option value={1280}>1280 像素</option>
              <option value={960}>960 像素</option>
            </select>
          </div>

          <div className="opt-row">
            <span className="k">录制鼠标指针</span>
            <button
              type="button"
              role="switch"
              aria-checked={options.recordCursor}
              aria-label="录制鼠标指针"
              disabled={locked}
              onClick={() => void onOptionsChange({ ...options, recordCursor: !options.recordCursor })}
              className={cx("toggle", options.recordCursor && "is-on")}
            />
          </div>

          <div className="opt-row">
            <span className="k">
              <span>改善渐变色彩</span>
              <Hint label="改善渐变色彩说明">
                使用抖动算法按画面生成色表，减少渐变色带，编码耗时和文件体积会略增。
              </Hint>
            </span>
            <button
              type="button"
              role="switch"
              aria-checked={options.optimizeColors}
              aria-label="改善渐变色彩"
              disabled={locked}
              onClick={() => void onOptionsChange({ ...options, optimizeColors: !options.optimizeColors })}
              className={cx("toggle", options.optimizeColors && "is-on")}
            />
          </div>
        </section>

        {active && (
          <div className="rec-metrics">
            <div>
              <span className="m-label">有效时长</span>
              <strong className="m-val mono">{formatDuration(snapshot.elapsedMs)}</strong>
            </div>
            <div>
              <span className="m-label">已采集帧</span>
              <strong className="m-val">{snapshot.frames}</strong>
            </div>
            <div>
              <span className="m-label">丢帧</span>
              <strong className="m-val">{snapshot.droppedFrames}</strong>
            </div>
          </div>
        )}
      </div>

      <div className="sidebar-footer">
        {snapshot.countdown !== null ? (
          <button
            type="button"
            disabled={busy}
            onClick={onCancel}
            className="btn btn-secondary h-[44px] w-full text-[13px] font-medium"
          >
            {snapshot.countdown} 秒后开始 · 取消录制
          </button>
        ) : active ? (
          <div className="flex gap-2">
            {controls.canPause ? (
              <button
                type="button"
                disabled={busy}
                onClick={onPause}
                className="btn btn-secondary h-[40px] flex-1"
              >
                <Pause size={15} weight="fill" />
                暂停
              </button>
            ) : (
              <button
                type="button"
                disabled={busy}
                onClick={onResume}
                className="primary-button h-[40px] flex-1"
              >
                <Play size={15} weight="fill" />
                继续
              </button>
            )}
            {snapshot.status === "paused" && mode === "region" && (
              <button
                type="button"
                disabled={busy}
                onClick={onMove}
                aria-label="移动录制区域"
                title="移动录制区域"
                className="btn btn-secondary h-[40px] w-[40px] shrink-0 !p-0"
              >
                <ArrowsOutCardinal size={16} />
              </button>
            )}
            <button
              type="button"
              disabled={busy}
              onClick={onStop}
              className="btn btn-secondary h-[40px] flex-1 text-[var(--danger)]"
            >
              <Stop size={15} weight="fill" />
              停止保存
            </button>
          </div>
        ) : (
          <>
            {mode === "region" && region && (
              <div className="mb-2 flex items-center justify-between text-[11px] text-[var(--text-tertiary)] mono num">
                <span>已选 {region.width} × {region.height}</span>
                {output && <span>输出 {output.width}×{output.height}</span>}
              </div>
            )}
            <div className="range-actions mb-2.5">
              <button
                type="button"
                className="btn btn-secondary accent-text"
                disabled={locked}
                onClick={onSelectRegion}
              >
                <Crosshair size={15} />
                {mode === "region" && region ? "重新框选" : "选择区域"}
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                disabled={locked || !snapshot.lastRegion}
                title={snapshot.lastRegion ? `上次 ${snapshot.lastRegion.width} × ${snapshot.lastRegion.height}` : undefined}
                onClick={onUseLastRegion}
              >
                <ClockCounterClockwise size={15} />
                使用上次区域
              </button>
            </div>
            <button
              type="button"
              disabled={busy || !controls.canStart || (mode !== "region" && !region)}
              onClick={onStart}
              className="btn-record"
            >
              <span className="rec-dot" aria-hidden />
              <span className="label">{snapshot.status === "saving" ? "正在保存 GIF…" : "开始录制"}</span>
              <kbd>Ctrl+Shift+F9</kbd>
            </button>
          </>
        )}
      </div>
    </aside>
  );
}
