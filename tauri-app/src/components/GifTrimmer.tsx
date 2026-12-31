import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { ArrowLeft, ArrowRight, FloppyDisk, Pause, Play, Scissors, Trash } from "@phosphor-icons/react";
import type { Bridge } from "../bridge";
import type { HistoryEntry, TrimPreview, TrimSession } from "../types";
import { usePresence } from "../usePresence";
import { keepFromExcluded, rangeSelect, stepIndex, toggleSelection, totalDurationMs, groupTrimFrames, groupForFrame, selectFrameRange } from "../trim";
import { useTrimTiles } from "../useTrimTiles";
import { formatBytes, formatDuration } from "../format";
import { TrimTimeline } from "./TrimTimeline";

export function GifTrimmer({ entry, bridge, onClose, onSaved }: {
  entry: HistoryEntry | null;
  bridge: Bridge;
  onClose: () => void;
  onSaved: (entry: HistoryEntry) => void;
}) {
  const page = useRef<HTMLDivElement>(null);
  const retained = useRef<HistoryEntry | null>(null);
  if (entry) retained.current = entry;
  const shownEntry = entry ?? retained.current;
  const present = usePresence(entry !== null, 200);
  const activeSession = useRef({ entry });
  if (activeSession.current.entry !== entry) activeSession.current = { entry };
  const loadedSession = useRef<object | null>(null);

  const [session, setSession] = useState<TrimSession | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [excluded, setExcluded] = useState<Set<number>>(new Set());
  const [undoStack, setUndoStack] = useState<Set<number>[]>([]);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [anchor, setAnchor] = useState<number | null>(null);
  const [current, setCurrent] = useState(0);
  const [frameImage, setFrameImage] = useState<string | null>(null);
  const [preview, setPreview] = useState<TrimPreview | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [saveName, setSaveName] = useState("");
  const dragging = useRef(false);
  const frameCache = useRef(new Map<number, string>());

  const frameCount = session?.frameCount ?? 0;
  const keep = useMemo(() => keepFromExcluded(frameCount, excluded), [frameCount, excluded]);
  const keepKey = keep.join(",");
  const groups = useMemo(() => groupTrimFrames(session?.frames ?? []), [session]);
  const groupIndex = groupForFrame(groups, current);
  const currentGroup = groups[groupIndex];
  const overviewIndices = useMemo(() => groups.map((group) => group.start), [groups]);
  const detailIndices = useMemo(() => currentGroup ? Array.from({ length: currentGroup.end - currentGroup.start }, (_, offset) => currentGroup.start + offset) : [], [currentGroup]);
  const readySession = loadedSession.current === activeSession.current ? session : null;
  const overview = useTrimTiles(bridge, entry?.id, readySession, overviewIndices);
  const detail = useTrimTiles(bridge, entry?.id, readySession, detailIndices);
  const thumbnailError = detail.error || overview.error;

  useEffect(() => {
    if (!entry) return;
    let cancelled = false;
    const loadingSession = activeSession.current;
    setBusy(false);
    setSession(null); setError(null); setExcluded(new Set()); setUndoStack([]); setSelected(new Set());
    setAnchor(null); setCurrent(0); setFrameImage(null); setPreview(null); setPreviewing(false); setSaveName("");
    frameCache.current = new Map();
    bridge.getTrimSession(entry.id)
      .then((value) => {
        if (!cancelled) {
          loadedSession.current = loadingSession;
          frameCache.current.set(0, value.firstFrame);
          setFrameImage(value.firstFrame); setSession(value); setSaveName(value.name.replace(/\.gif$/i, ""));
        }
      })
      .catch((reason) => { if (!cancelled) setError(String(reason)); });
    return () => { cancelled = true; };
  }, [bridge, entry?.id]);

  // 只显示"当前选中帧"的静态画面（来自后端全分辨率单帧）
  useEffect(() => {
    if (!entry || !session || loadedSession.current !== activeSession.current) return;
    const cached = frameCache.current.get(current);
    if (cached) { setFrameImage(cached); return; }
    let cancelled = false;
    const timer = setTimeout(() => {
      bridge.getTrimFrame(entry.id, current)
        .then((url) => { if (!cancelled) { frameCache.current.set(current, url); setFrameImage(url); } })
        .catch((reason) => { if (!cancelled) setError(String(reason)); });
    }, 80);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [bridge, entry?.id, session, current]);

  // 动图预览：只有用户点了"预览结果"才生成
  useEffect(() => {
    if (!entry || !session || !previewing) return;
    if (keep.length === 0) { setPreview(null); return; }
    let cancelled = false;
    setPreview(null);
    bridge.previewTrim(entry.id, keep)
      .then((value) => { if (!cancelled) setPreview(value); })
      .catch((reason) => { if (!cancelled) setError(String(reason)); });
    return () => { cancelled = true; };
  }, [bridge, entry?.id, session, previewing, keepKey]);

  useEffect(() => {
    if (!present) return;
    const previous = document.activeElement as HTMLElement | null;
    page.current?.focus();
    const release = () => { dragging.current = false; };
    window.addEventListener("pointerup", release);
    window.addEventListener("pointercancel", release);
    window.addEventListener("blur", release);
    return () => {
      window.removeEventListener("pointerup", release);
      window.removeEventListener("pointercancel", release);
      window.removeEventListener("blur", release);
      previous?.focus();
    };
  }, [present]);

  if (!present || !shownEntry) return null;

  const pushUndo = () => setUndoStack((stack) => [...stack, excluded]);
  const deleteSelected = () => {
    if (selected.size === 0) return;
    pushUndo();
    setExcluded((set) => { const next = new Set(set); for (const i of selected) next.add(i); return next; });
    setSelected(new Set());
  };
  const excludeRange = (from: number, to: number) => {
    pushUndo();
    setExcluded((set) => { const next = new Set(set); for (let i = Math.max(0, from); i <= Math.min(frameCount - 1, to); i++) next.add(i); return next; });
  };
  const undo = () => {
    const last = undoStack[undoStack.length - 1];
    if (!last) return;
    setExcluded(last);
    setUndoStack(undoStack.slice(0, -1));
  };
  const reset = () => { pushUndo(); setExcluded(new Set()); };
  const move = (delta: number) => setCurrent((value) => stepIndex(value, delta, frameCount));
  const pick = (index: number, mode: "set" | "range" | "toggle") => {
    setCurrent(index);
    if (mode === "range") setSelected(new Set(rangeSelect(anchor ?? index, index)));
    else if (mode === "toggle") setSelected(toggleSelection(selected, index));
    else { setSelected(new Set([index])); setAnchor(index); }
  };
  const save = async (overwrite = false) => {
    if (!entry || keep.length === 0 || busy) return;
    const savingSession = activeSession.current;
    setBusy(true); setError(null);
    try {
      const saved = await bridge.saveTrim(entry.id, keep, overwrite ? undefined : saveName.trim() || undefined, overwrite);
      onSaved(saved);
      if (activeSession.current === savingSession) onClose();
    } catch (reason) {
      if (activeSession.current === savingSession) setError(String(reason));
    } finally {
      if (activeSession.current === savingSession) setBusy(false);
    }
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.target instanceof HTMLElement && event.target.closest("input,textarea,[contenteditable='true']")) return;
    const key = event.key;
    if (key === "Escape") { event.preventDefault(); onClose(); return; }
    if (key === "ArrowLeft") { event.preventDefault(); move(event.shiftKey ? -10 : -1); return; }
    if (key === "ArrowRight") { event.preventDefault(); move(event.shiftKey ? 10 : 1); return; }
    if (key === "Home") { event.preventDefault(); setCurrent(0); return; }
    if (key === "End") { event.preventDefault(); setCurrent(Math.max(0, frameCount - 1)); return; }
    if (key === " ") { event.preventDefault(); setPreviewing((value) => !value); return; }
    if (key === "Delete") { event.preventDefault(); deleteSelected(); return; }
    if ((event.ctrlKey || event.metaKey) && key.toLowerCase() === "a") { event.preventDefault(); setSelected(selectFrameRange(new Set(), excluded, 0, frameCount, false)); return; }
    if ((event.ctrlKey || event.metaKey) && key.toLowerCase() === "z") { event.preventDefault(); undo(); return; }
  };

  const duration = session ? totalDurationMs(session.frames, keep) : 0;

  return <div
    ref={page}
    role="dialog"
    aria-modal="true"
    aria-labelledby="trim-title"
    tabIndex={-1}
    onKeyDown={onKeyDown}
    data-state={entry ? "open" : "closed"}
    aria-hidden={!entry || undefined}
    className="trim-page fixed inset-x-0 bottom-0 top-[var(--titlebar-h)] z-[80] flex flex-col outline-none">
    <div className="flex h-[52px] shrink-0 items-center gap-3 border-b border-[var(--border-divider)] bg-white px-4">
      <button className="secondary-button" onClick={onClose}><ArrowLeft size={15} />返回列表</button>
      <h2 id="trim-title" className="min-w-0 truncate text-[13px] font-semibold text-[var(--text-primary)]">剪辑 · {shownEntry.name}</h2>
      <span className="ml-auto hidden shrink-0 text-[11px] text-[var(--text-tertiary)] xl:block">← → 逐帧 · Shift 跳 10 · Space 预览 · Delete 删除选中 · Ctrl+Z 撤销</span>
    </div>

    <div className="trim-content min-h-0 flex-1 overflow-auto">
      <div className="trim-content-inner flex h-full min-h-[280px] w-full flex-col gap-3 p-4">
        {(error || thumbnailError) && <div role="alert" className="shrink-0 rounded-[8px] border border-[#F1C5C6] bg-[#FCEDED] p-3 text-xs text-[var(--danger)]">{error || thumbnailError}</div>}
        {!session ? (!error && <p className="py-24 text-center text-[13px] text-[var(--text-tertiary)]">正在读取 GIF…</p>) : <div className="trim-workspace">
          <div className="trim-preview-column">
          <div className="relative min-h-[160px] flex-1 rounded-[8px] border border-[var(--border-subtle)] bg-white">
            <div className="absolute inset-4 flex items-center justify-center">
            {previewing
              ? (preview ? <img src={preview.dataUrl} alt="剪辑结果预览" className="preview-image h-full w-full object-contain" />
                : <span className="text-[13px] text-[var(--text-tertiary)]">{keep.length === 0 ? "至少保留一帧" : "正在生成预览…"}</span>)
              : (frameImage ? <img src={frameImage} alt={`第 ${Math.min(current + 1, frameCount)} 帧`} className="preview-image h-full w-full object-contain" />
                : <span className="text-[13px] text-[var(--text-tertiary)]">正在读取第 {Math.min(current + 1, frameCount)} 帧…</span>)}
            </div>
            {previewing && <span className="absolute left-3 top-3 rounded-full bg-[var(--accent)] px-2 py-0.5 text-[11px] font-medium text-white">播放中</span>}
          </div>
          <div className="shrink-0 text-center text-[11px] text-[var(--text-tertiary)]">
            {previewing ? "正在播放保留帧的最终结果" : `第 ${Math.min(current + 1, frameCount)} 帧（选中帧的静态画面）`}
          </div>
          </div>
          <aside className="trim-sidebar" aria-label="剪辑帧列表">
          <TrimTimeline session={session} groups={groups} groupIndex={groupIndex} overview={overview.tiles} detail={detail.tiles} loading={detail.loading}
            current={current} selected={selected} excluded={excluded}
            onSelectGroup={(invert) => { if (currentGroup) setSelected((value) => selectFrameRange(value, excluded, currentGroup.start, currentGroup.end, invert)); }}
            onGroupPick={(index, mode) => { dragging.current = false; if (mode === "set") setCurrent(index); else pick(index, mode); }}
            onPick={(index, mode) => { pick(index, mode); dragging.current = mode === "set"; }}
            onExtend={(index, pressed) => {
              if (!pressed) { dragging.current = false; return; }
              if (dragging.current && anchor !== null) setSelected(new Set(rangeSelect(anchor, index)));
            }} />

          <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-[var(--text-tertiary)]">
            <span>已选 <strong className="text-[var(--accent)]">{selected.size}</strong> 帧</span>
            {overview.loading && <span role="status">正在加载时间组 {overview.tiles.size} / {groups.length}</span>}
            <span className="flex items-center gap-1"><span className="inline-block h-2.5 w-2.5 rounded-[3px] border border-[var(--accent)] bg-[var(--accent-soft)]" />选中</span>
            <span className="flex items-center gap-1"><span className="inline-block h-2.5 w-2.5 rounded-[3px] border-2 border-[var(--accent)]" />当前帧</span>
            <span className="flex items-center gap-1"><span className="inline-block h-2.5 w-2.5 rounded-[3px] border border-[var(--border-control)] bg-[var(--surface-subtle)]" />已排除</span>
          </div>
          </aside>
        </div>}
      </div>
    </div>

    <div className="shrink-0 border-t border-[var(--border-divider)] bg-white px-5 py-3">
      <div className="w-full">
        <div className="mb-2.5 flex flex-wrap items-center gap-2">
          <button className="secondary-button" disabled={!session} onClick={() => setPreviewing((value) => !value)}>
            {previewing ? <Pause size={14} /> : <Play size={14} />}{previewing ? "停止预览" : "预览结果"}
          </button>
          <span className="mx-0.5 h-4 w-px bg-[var(--border-subtle)]" />
          <button className="secondary-button" disabled={!session} onClick={() => move(-1)}><ArrowLeft size={14} /></button>
          <button className="secondary-button" disabled={!session} onClick={() => move(1)}><ArrowRight size={14} /></button>
          <span className="mx-0.5 h-4 w-px bg-[var(--border-subtle)]" />
          <button className="secondary-button" disabled={!session || selected.size === 0} onClick={deleteSelected}><Trash size={14} />删除选中</button>
          <button className="secondary-button" disabled={!session} onClick={() => excludeRange(0, current - 1)}>删除之前全部</button>
          <button className="secondary-button" disabled={!session} onClick={() => excludeRange(current + 1, frameCount - 1)}>删除之后全部</button>
          <button className="secondary-button" disabled={!session} onClick={reset}>重置</button>
          <button className="secondary-button" disabled={undoStack.length === 0} onClick={undo}>撤销</button>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <span className="mr-auto text-xs text-[var(--text-tertiary)] tabular-nums">
            {session ? <>共 {frameCount} 帧 · 保留 {keep.length} 帧 · 总时长 {formatDuration(duration)}{preview ? ` · ${formatBytes(preview.bytes)}` : ""}</> : "—"}
          </span>
          <input
            value={saveName}
            onChange={(event) => setSaveName(event.target.value)}
            aria-label="另存文件名"
            placeholder="文件名"
            className="h-8 w-44 rounded-[6px] border border-[var(--border-control)] bg-white px-2.5 text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none" />
          <button className="secondary-button" disabled={!session || keep.length === 0 || busy} title={`覆盖 ${shownEntry.name}`} onClick={() => void save(true)}>
            <FloppyDisk size={15} />覆盖保存</button>
          <button className="primary-button" disabled={!session || keep.length === 0 || busy} onClick={() => void save()}>
            <FloppyDisk size={15} />{busy ? "正在保存…" : "另存为新文件"}</button>
        </div>
        <p className="mt-2 flex items-center gap-1 text-[11px] text-[var(--text-tertiary)]"><Scissors size={12} />覆盖保存替换原 GIF；另存为「{saveName || "原文件名"}-剪辑.gif」保留原文件</p>
      </div>
    </div>
  </div>;
}
