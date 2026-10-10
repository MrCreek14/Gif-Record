import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { convertFileSrc } from "@tauri-apps/api/core";
import { ArrowsInSimple, ArrowsOutSimple, ArrowSquareOut, FolderOpen, Minus, Plus, Scissors, X } from "@phosphor-icons/react";
import type { Bridge } from "../bridge";
import type { HistoryEntry, RecordingPreview as PreviewMetadata } from "../types";
import { formatBytes, formatDuration } from "../format";
import { usePresence } from "../usePresence";

export function RecordingPreview({ entry, bridge, onClose, onTrim }: { entry: HistoryEntry | null; bridge: Bridge; onClose: () => void; onTrim: (entry: HistoryEntry) => void }) {
  const [preview, setPreview] = useState<PreviewMetadata | null>(null), [error, setError] = useState<string | null>(null), [attempt, setAttempt] = useState(0);
  const [maximized, setMaximized] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [stageSize, setStageSize] = useState({ w: 0, h: 0 });
  const dialog = useRef<HTMLDivElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const retained = useRef<HistoryEntry | null>(null);
  if (entry) retained.current = entry;
  const shownEntry = entry ?? retained.current;
  const open = entry !== null;
  const present = usePresence(open);
  useEffect(() => {
    if (!entry) return;
    let cancelled = false;
    setPreview(null); setError(null); setMaximized(false); setZoom(1);
    void bridge.getRecordingPreview(entry.id).then(value => { if (!cancelled) setPreview(value); }).catch(reason => { if (!cancelled) setError(String(reason)); });
    return () => { cancelled = true; };
  }, [bridge, entry?.id, attempt]);
  useEffect(() => {
    if (!open) return;
    const previous = document.activeElement as HTMLElement | null; dialog.current?.focus();
    const keydown = (event: KeyboardEvent) => { if (event.key === "Escape") { event.preventDefault(); onClose(); } else if (event.key === "Tab") { const elements = dialog.current?.querySelectorAll<HTMLElement>("button:not(:disabled),[tabindex='0']"); if (!elements?.length) return; const first = elements[0]!, last = elements[elements.length - 1]!; if (event.shiftKey && (document.activeElement === first || document.activeElement === dialog.current)) { event.preventDefault(); last.focus(); } else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); } } };
    document.addEventListener("keydown", keydown); return () => { document.removeEventListener("keydown", keydown); previous?.focus(); };
  }, [onClose, open]);
  useEffect(() => {
    const el = stage.current;
    if (!present || !el) return;
    const wheel = (event: WheelEvent) => { event.preventDefault(); setZoom((value) => Math.min(4, Math.max(0.25, value * (event.deltaY < 0 ? 1.1 : 0.9)))); };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  }, [present, preview]);
  useEffect(() => {
    const el = stage.current;
    if (!present || !el || !preview) return;
    const update = () => setStageSize({ w: Math.max(0, el.clientWidth - 24), h: Math.max(0, el.clientHeight - 24) });
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, [present, preview]);
  const pan = useRef<{ x: number; y: number; left: number; top: number } | null>(null);
  const startPan = (event: ReactPointerEvent<HTMLDivElement>) => {
    const el = stage.current;
    if (!el || event.button !== 0 || (el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight)) return;
    event.preventDefault();
    pan.current = { x: event.clientX, y: event.clientY, left: el.scrollLeft, top: el.scrollTop };
    el.setPointerCapture(event.pointerId);
  };
  const doPan = (event: ReactPointerEvent<HTMLDivElement>) => {
    const el = stage.current, start = pan.current;
    if (!el || !start) return;
    el.scrollLeft = start.left - (event.clientX - start.x);
    el.scrollTop = start.top - (event.clientY - start.y);
  };
  const endPan = (event: ReactPointerEvent<HTMLDivElement>) => {
    const el = stage.current;
    pan.current = null;
    if (el?.hasPointerCapture(event.pointerId)) el.releasePointerCapture(event.pointerId);
  };
  const action = async (run: () => Promise<void>) => { try { await run(); } catch (reason) { setError(String(reason)); } };
  if (!present || !shownEntry) return null;
  // 适应窗口基准
  const fit = preview && stageSize.w > 0 && stageSize.h > 0 ? Math.min(stageSize.w / preview.width, stageSize.h / preview.height) : 1;
  const shownWidth = preview ? Math.max(1, preview.width * fit * zoom) : 0;
  const shownHeight = preview ? Math.max(1, preview.height * fit * zoom) : 0;
  const canPan = preview !== null && (shownWidth > stageSize.w + 1 || shownHeight > stageSize.h + 1);
  return <div data-state={entry ? "open" : "closed"} aria-hidden={!entry || undefined} className="preview-overlay fixed inset-0 z-[80] flex items-center justify-center p-5" onPointerDown={event => { if (event.target === event.currentTarget) onClose(); }}>
    <div
      ref={dialog}
      role="dialog"
      aria-modal="true"
      aria-labelledby="preview-title"
      tabIndex={-1}
      className={`preview-dialog flex flex-col rounded-2xl border border-slate-200 bg-white outline-none ${maximized ? "h-full w-full max-w-none" : "h-[min(640px,90vh)] w-full max-w-[780px]"}`}>
      <div className="flex shrink-0 items-center justify-between gap-4 border-b border-slate-200 px-5 py-4">
        <h2
          id="preview-title"
          title={shownEntry.name}
          className="min-w-0 truncate text-sm font-semibold">{shownEntry.name}</h2>
        <div className="flex shrink-0 items-center gap-1">
          <button
            aria-label={maximized ? "还原预览" : "最大化预览"}
            title={maximized ? "还原" : "最大化"}
            onClick={() => setMaximized(value => !value)}
            className="grid h-8 w-8 place-items-center rounded-lg text-slate-500 hover:bg-slate-100">
            {maximized ? <ArrowsInSimple size={18} /> : <ArrowsOutSimple size={18} />}
          </button>
          <button
            aria-label="关闭预览"
            onClick={onClose}
            className="grid h-8 w-8 place-items-center rounded-lg text-slate-500 hover:bg-slate-100">
            <X size={18} />
          </button>
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-hidden p-5">{error ? <div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-700">{error}<button onClick={() => setAttempt(value => value + 1)} className="ml-3 underline">重试</button>
      </div> : preview ? <div className="flex h-full min-h-0 flex-col gap-2">
        <div
          ref={stage}
          onPointerDown={startPan}
          onPointerMove={doPan}
          onPointerUp={endPan}
          onPointerCancel={endPan}
          onLostPointerCapture={() => { pan.current = null; }}
          className={`min-h-0 flex-1 touch-none overflow-hidden rounded-lg border border-slate-200 bg-slate-100 p-3 ${canPan ? "stage-pan" : ""}`}>
          <div className="flex min-h-full w-max min-w-full items-center justify-center">
            <img
              src={bridge.isPreview ? preview.path : convertFileSrc(preview.path)}
              alt={shownEntry.name}
              draggable={false}
              onError={() => setError("无法显示此 GIF，请重试或在外部打开")}
              style={{ width: shownWidth, height: shownHeight, maxWidth: "none" }}
              className="preview-image shrink-0 select-none" />
          </div>
        </div>
        <div className="flex shrink-0 items-center justify-end gap-1 text-xs text-slate-500">
          <button aria-label="缩小" title="缩小" onClick={() => setZoom(value => Math.max(0.25, value / 1.2))} className="grid h-7 w-7 place-items-center rounded-md text-slate-500 hover:bg-slate-100"><Minus size={15} /></button>
          <span className="w-12 text-center tabular-nums text-slate-600">{Math.round(zoom * 100)}%</span>
          <button aria-label="放大" title="放大" onClick={() => setZoom(value => Math.min(4, value * 1.2))} className="grid h-7 w-7 place-items-center rounded-md text-slate-500 hover:bg-slate-100"><Plus size={15} /></button>
          <span className="ml-1 text-slate-400">滚轮缩放 · 拖动平移</span>
        </div>
      </div> : <p className="py-16 text-center text-sm text-slate-500">正在读取 GIF…</p>}</div>
      <div className="flex shrink-0 flex-wrap items-center gap-3 border-t border-slate-200 px-5 py-4">
        <button className="primary-button" onClick={() => onTrim(shownEntry)}>
          <Scissors size={16} />剪辑</button>
        <span className="mr-auto text-xs text-slate-500">{preview && `${preview.width} × ${preview.height} · ${formatDuration(preview.durationMs)} · ${formatBytes(preview.bytes)}`}</span>
        <button className="secondary-button" onClick={() => void action(() => bridge.revealRecording(shownEntry.id))}>
          <FolderOpen size={16} />定位文件</button>
        <button className="secondary-button" onClick={() => void action(() => bridge.openRecording(shownEntry.id))}>
          <ArrowSquareOut size={16} />外部打开</button>
      </div>
    </div>
  </div>;
}
