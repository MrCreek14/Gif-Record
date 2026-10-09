import { useEffect, useRef, useState } from "react";
import { convertFileSrc } from "@tauri-apps/api/core";
import { ArrowSquareOut, FolderOpen, X } from "@phosphor-icons/react";
import type { Bridge } from "../bridge";
import type { HistoryEntry, RecordingPreview as PreviewMetadata } from "../types";
import { formatBytes, formatDuration } from "../format";
import { usePresence } from "../usePresence";
export function RecordingPreview({ entry, bridge, onClose }: { entry: HistoryEntry | null; bridge: Bridge; onClose: () => void }) {
  const [preview, setPreview] = useState<PreviewMetadata | null>(null), [error, setError] = useState<string | null>(null), [attempt, setAttempt] = useState(0);
  const dialog = useRef<HTMLDivElement>(null);
  const retained = useRef<HistoryEntry | null>(null);
  if (entry) retained.current = entry;
  const shownEntry = entry ?? retained.current;
  const present = usePresence(entry !== null);
  useEffect(() => { if (!entry) return; let cancelled = false; setPreview(null); setError(null); void bridge.getRecordingPreview(entry.id).then(value => { if (!cancelled) setPreview(value); }).catch(reason => { if (!cancelled) setError(String(reason)); }); return () => { cancelled = true; }; }, [bridge, entry?.id, attempt]);
  useEffect(() => {
    if (!present) return;
    const previous = document.activeElement as HTMLElement | null; dialog.current?.focus();
    const keydown = (event: KeyboardEvent) => { if (event.key === "Escape") { event.preventDefault(); onClose(); } else if (event.key === "Tab") { const elements = dialog.current?.querySelectorAll<HTMLElement>("button:not(:disabled),[tabindex='0']"); if (!elements?.length) return; const first = elements[0]!, last = elements[elements.length - 1]!; if (event.shiftKey && (document.activeElement === first || document.activeElement === dialog.current)) { event.preventDefault(); last.focus(); } else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); } } };
    document.addEventListener("keydown", keydown); return () => { document.removeEventListener("keydown", keydown); previous?.focus(); };
  }, [onClose, present]);
  const action = async (run: () => Promise<void>) => { try { await run(); } catch (reason) { setError(String(reason)); } };
  if (!present || !shownEntry) return null;
  return <div data-state={entry ? "open" : "closed"} aria-hidden={!entry || undefined} className="preview-overlay fixed inset-0 z-[80] flex items-center justify-center p-5" onPointerDown={event => { if (event.target === event.currentTarget) onClose(); }}>
    <div
      ref={dialog}
      role="dialog"
      aria-modal="true"
      aria-labelledby="preview-title"
      tabIndex={-1}
      className="preview-dialog flex max-h-[90vh] w-full max-w-[780px] flex-col rounded-2xl border border-slate-200 bg-white outline-none">
      <div className="flex items-center justify-between gap-4 border-b border-slate-200 px-5 py-4">
        <h2
          id="preview-title"
          title={shownEntry.name}
          className="min-w-0 truncate text-sm font-semibold">{shownEntry.name}</h2>
        <button
          aria-label="关闭预览"
          onClick={onClose}
          className="grid h-8 w-8 shrink-0 place-items-center rounded-lg text-slate-500 hover:bg-slate-100">
          <X size={18} />
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-auto p-5">{error ? <div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-700">{error}<button onClick={() => setAttempt(value => value + 1)} className="ml-3 underline">重试</button>
      </div> : preview ? <div className="flex min-h-40 items-center justify-center rounded-lg border border-slate-200 bg-slate-100 p-3">
        <img
          src={bridge.isPreview ? preview.path : convertFileSrc(preview.path)}
          alt={shownEntry.name}
          onError={() => setError("无法显示此 GIF，请重试或在外部打开")}
          className="preview-image max-h-[55vh] max-w-full object-contain" />
      </div> : <p className="py-16 text-center text-sm text-slate-500">正在读取 GIF…</p>}</div>
      <div className="flex flex-wrap items-center gap-3 border-t border-slate-200 px-5 py-4">
        <span className="mr-auto text-xs text-slate-500">{preview && `${preview.width} × ${preview.height} · ${formatDuration(preview.durationMs)} · ${formatBytes(preview.bytes)}`}</span>
        <button className="secondary-button" onClick={() => void action(() => bridge.revealRecording(shownEntry.id))}>
          <FolderOpen size={16} />定位文件</button>
        <button className="primary-button" onClick={() => void action(() => bridge.openRecording(shownEntry.id))}>
          <ArrowSquareOut size={16} />外部打开</button>
      </div>
    </div>
  </div>;
}
