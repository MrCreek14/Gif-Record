import { useRef, useState, type FormEvent } from "react";
import type { Bridge } from "../bridge";
import type { ConversionResult, HistoryEntry, VideoSource } from "../types";
import { Modal } from "./AppDialogs";

export type ConversionInput =
  | { kind: "video"; source: VideoSource; outputDir: string }
  | { kind: "gif"; source: HistoryEntry };

export function ConversionDialog({ input, bridge, suspended, onClose }: {
  input: ConversionInput;
  bridge: Bridge;
  suspended: boolean;
  onClose: () => void;
}) {
  const [start, setStart] = useState("0"), [end, setEnd] = useState("");
  const [fps, setFps] = useState(15), [maxDimension, setMaxDimension] = useState(960);
  const [running, setRunning] = useState(false), [cancelling, setCancelling] = useState(false);
  const [progress, setProgress] = useState<number | null>();
  const [result, setResult] = useState<ConversionResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const job = useRef(false);
  const source = input.source;
  const video = input.kind === "video" ? input.source : null;
  const title = video ? "视频转 GIF" : "导出 MP4";

  /**
   * 开始转换
   */
  const convert = async (event: FormEvent) => {
    event.preventDefault();
    if (job.current || result) return;
    const startMs = Math.round(Number(start) * 1000);
    const endMs = end === "" ? null : Math.round(Number(end) * 1000);
    if (video && (!Number.isFinite(startMs) || startMs < 0 || startMs >= video.durationMs
      || (endMs !== null && (!Number.isFinite(endMs) || endMs <= startMs || endMs > video.durationMs)))) {
      setError("请输入视频时长内的有效起止时间");
      return;
    }
    job.current = true;
    setRunning(true);
    setProgress(undefined);
    setError(null);
    try {
      const saved = input.kind === "video"
        ? await bridge.convertVideoToGif(input.source.path, { startMs, endMs, fps, maxDimension }, setProgress)
        : await bridge.convertGifToVideo(input.source.id, setProgress);
      setResult(saved);
    } catch (reason) {
      setError(String(reason));
    } finally {
      job.current = false;
      setRunning(false);
      setCancelling(false);
    }
  };

  /**
   * 取消转换
   */
  const cancel = async () => {
    setCancelling(true);
    try {
      await bridge.cancelConversion();
    } catch (reason) {
      setError(String(reason));
      setCancelling(false);
    }
  };

  if (suspended) return null;
  return <Modal title={title} onClose={() => { if (!job.current) onClose(); }}>
    <form onSubmit={event => void convert(event)}>
      <div className="space-y-4 px-5 py-4 text-[13px]">
        <div className="min-w-0">
          <p className="truncate font-medium text-[var(--text-primary)]" title={source.name}>{source.name}</p>
          {video && <p className="mt-1 text-xs text-[var(--text-tertiary)] tabular-nums">{video.width} × {video.height} · {video.durationMs / 1000} 秒</p>}
        </div>
        {!result && (input.kind === "video" ? <fieldset disabled={running} className="grid grid-cols-2 gap-3">
          <label className="text-xs text-[var(--text-secondary)]">
            开始时间（秒）
            <input type="number" min={0} step={0.001} required value={start} onChange={event => setStart(event.target.value)}
              className="mt-1 block h-8 w-full rounded-[6px] border border-[var(--border-control)] bg-white px-2.5 text-xs text-[var(--text-primary)]" />
          </label>
          <label className="text-xs text-[var(--text-secondary)]">
            结束时间（秒）
            <input type="number" min={0} step={0.001} value={end} placeholder="到视频末尾" onChange={event => setEnd(event.target.value)}
              className="mt-1 block h-8 w-full rounded-[6px] border border-[var(--border-control)] bg-white px-2.5 text-xs text-[var(--text-primary)]" />
          </label>
          <label className="text-xs text-[var(--text-secondary)]">
            帧率
            <select value={fps} onChange={event => setFps(Number(event.target.value))}
              className="app-select app-select-compact mt-1 block w-full">
              {[10, 15, 24, 30].map(value => <option key={value} value={value}>{value} FPS</option>)}
            </select>
          </label>
          <label className="text-xs text-[var(--text-secondary)]">
            输出尺寸
            <select value={maxDimension} onChange={event => setMaxDimension(Number(event.target.value))}
              className="app-select app-select-compact mt-1 block w-full">
              {[960, 1280, 1920].map(size => <option key={size} value={size}>长边 ≤ {size} 像素</option>)}
              <option value={0}>原始尺寸</option>
            </select>
          </label>
          <p className="col-span-2 break-all text-[11px] leading-5 text-[var(--text-tertiary)]">保存到 {input.outputDir}</p>
        </fieldset> : <p className="text-xs leading-5 text-[var(--text-tertiary)]">在原 GIF 所在目录保存无声 MP4。透明区域铺白底，动画播放一遍。</p>)}
        {running && <div role="status" className="space-y-2 text-xs text-[var(--text-secondary)]">
          <p>{cancelling ? "正在取消…" : typeof progress === "number" ? `正在转换 ${progress}%` : "正在转换…"}</p>
          <progress max={100} value={progress ?? undefined} aria-label="转换进度" className="block h-2 w-full accent-[var(--accent)]" />
        </div>}
        {result && <p role="status" className="break-all text-xs font-medium text-[var(--success)]">已保存 {result.name}</p>}
        {error && <p role="alert" className="break-words text-xs text-[var(--danger)]">{error}</p>}
      </div>
      <div className="flex justify-end gap-2 border-t border-[var(--border-divider)] bg-[var(--surface-sidebar)] px-5 py-3 text-xs">
        {running ? <button type="button" className="secondary-button" disabled={cancelling || progress === undefined} onClick={() => void cancel()}>取消转换</button>
          : <>
            <button type="button" className="secondary-button" onClick={onClose}>{result ? "完成" : "取消"}</button>
            {result
              ? <button type="button" className="primary-button" onClick={() => void bridge.revealConversion(result.path).catch(reason => setError(String(reason)))}>在文件夹中显示</button>
              : <button type="submit" className="primary-button">{video ? "开始转换" : "导出 MP4"}</button>}
          </>}
      </div>
    </form>
  </Modal>;
}
