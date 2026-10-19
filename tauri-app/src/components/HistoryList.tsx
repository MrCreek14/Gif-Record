import { useEffect, useMemo, useRef, useState } from "react";
import { Check, Copy, Crosshair, FilmStrip, Trash, X } from "@phosphor-icons/react";
import type { HistoryEntry } from "../types";
import { PAGE_SIZE, pageSlice } from "../paging";
import { baseName, formatBytes, formatDateTime, formatDuration } from "../format";
import { IconButton } from "./ui";
import { HistoryActionsMenu, type HistoryMenuHandle } from "./HistoryActionsMenu";

export function HistoryList({
  entries,
  onOpen,
  onPreview,
  onCopyPath,
  onCopyFile,
  busy,
  onReveal,
  onDelete,
  onThumbnail,
  onRename,
  onTrim,
}: {
  entries: HistoryEntry[];
  onOpen: (id: string) => Promise<void>;
  onPreview: (entry: HistoryEntry) => void;
  onCopyPath: (id: string) => Promise<void>;
  onCopyFile: (id: string) => Promise<void>;
  busy: boolean;
  onReveal: (id: string) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
  onThumbnail: (id: string) => Promise<string | null>;
  onRename: (id: string, name: string) => Promise<void>;
  onTrim: (entry: HistoryEntry) => void;
}) {
  const [visible, setVisible] = useState(PAGE_SIZE);
  const [thumbs, setThumbs] = useState<Record<string, string | null>>({});
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const requested = useRef(new Set<string>());
  const menuRefs = useRef(new Map<string, HistoryMenuHandle>());
  const page = useMemo(() => pageSlice(entries, visible), [entries, visible]);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);

  // 只为可见条目按需解码缩略图
  useEffect(() => {
    for (const entry of page.items) {
      const key = `${entry.id}:${entry.createdAt}:${entry.bytes}`;
      if (entry.thumbnail || thumbs[key] !== undefined || requested.current.has(key)) continue;
      requested.current.add(key);
      void onThumbnail(entry.id)
        .then((url) => {
          if (mounted.current) setThumbs((current) => ({ ...current, [key]: url }));
        })
        .catch(() => {
          if (mounted.current) setThumbs((current) => ({ ...current, [key]: null }));
        });
    }
  }, [page.items, onThumbnail]);

  if (entries.length === 0) {
    return (
      <div className="grid place-items-center py-14 text-center">
        <div className="grid h-14 w-14 place-items-center rounded-xl bg-slate-100 text-slate-400">
          <Crosshair size={26} weight="regular" />
        </div>
        <p className="mt-4 text-sm font-medium text-slate-700">还没有录制的 GIF</p>
        <p className="mt-1 max-w-xs text-sm text-slate-500">
          先在左侧选择录制区域，再点击“开始录制”。完成的文件会出现在这里。
        </p>
      </div>
    );
  }

  const startEdit = (entry: HistoryEntry) => {
    setEditingId(entry.id);
    setDraft(baseName(entry.name));
  };

  const commitEdit = (id: string) => {
    const clean = draft.trim();
    setEditingId(null);
    if (clean) onRename(id, clean);
  };

  return (
    <div>
      <ul className="">
        {page.items.map((entry) => {
          const source = entry.thumbnail ?? thumbs[`${entry.id}:${entry.createdAt}:${entry.bytes}`] ?? null;
          return (
            <li key={entry.id} className="history-row mb-2.5 flex items-center gap-3 rounded-xl border border-slate-200 bg-white p-3" onContextMenu={(event) => { event.preventDefault(); menuRefs.current.get(entry.id)?.openAt(event.clientX, event.clientY); }}>
              <button
                type="button"
                onClick={() => onPreview(entry)}
                title={`预览 ${entry.name}`}
                className="history-thumbnail h-12 w-16 shrink-0 overflow-hidden rounded-lg border border-slate-200 bg-slate-100"
              >
                {source ? (
                  <img src={source} alt="" className="h-full w-full object-contain" />
                ) : (
                  <span className="grid h-full w-full place-items-center text-slate-400">
                    <FilmStrip size={22} />
                  </span>
                )}
              </button>

              <div className="min-w-0 flex-1">
                {editingId === entry.id ? (
                  <div className="flex items-center gap-1">
                    <input
                      autoFocus
                      aria-label="录制名称"
                      value={draft}
                      onChange={(event) => setDraft(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key === "Enter") commitEdit(entry.id);
                        else if (event.key === "Escape") setEditingId(null);
                      }}
                      className="history-rename-input min-w-0 flex-1 rounded-md border border-slate-200 px-2 py-1 text-sm text-slate-900"
                    />
                    <IconButton label="保存名称" onClick={() => commitEdit(entry.id)}>
                      <Check size={18} weight="bold" />
                    </IconButton>
                    <IconButton label="取消改名" onClick={() => setEditingId(null)}>
                      <X size={18} weight="bold" />
                    </IconButton>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => startEdit(entry)}
                    title={`重命名 ${entry.name}`}
                    className="block max-w-full truncate text-left text-sm font-medium text-slate-900 transition-colors duration-150 hover:text-blue-700"
                  >
                    {entry.name}
                  </button>
                )}
                <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500">
                  <span className="tabular-nums">{formatDateTime(entry.createdAt)}</span>
                  <span className="tabular-nums">{formatDuration(entry.durationMs)}</span>
                  <span className="tabular-nums">{formatBytes(entry.bytes)}</span>
                </p>
              </div>

              <div className="flex shrink-0 items-center gap-1">
                <IconButton label={`复制 GIF 文件 ${entry.name}`} disabled={busy} onClick={() => void onCopyFile(entry.id)}>
                  <Copy size={18} />
                </IconButton>
                <HistoryActionsMenu
                  ref={(el) => { if (el) menuRefs.current.set(entry.id, el); else menuRefs.current.delete(entry.id); }}
                  entry={entry}
                  busy={busy}
                  onPreview={() => onPreview(entry)}
                  onTrim={() => onTrim(entry)}
                  onRename={async () => startEdit(entry)}
                  onCopyPath={() => onCopyPath(entry.id)}
                  onReveal={() => onReveal(entry.id)}
                  onOpen={() => onOpen(entry.id)}
                  onDelete={() => onDelete(entry.id)} />
                <IconButton label={`删除 ${entry.name}（移至回收站）`} danger disabled={busy} onClick={() => void onDelete(entry.id)}>
                  <Trash size={18} />
                </IconButton>
              </div>
            </li>
          );
        })}
      </ul>

      {page.hasMore && (
        <div className="pt-3">
          <button
            type="button"
            onClick={() => setVisible((current) => current + PAGE_SIZE)}
            className="w-full rounded-lg border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-600 shadow-sm transition-colors duration-150 hover:bg-slate-50"
          >
            加载更多（剩余 {page.remaining} 条）
          </button>
        </div>
      )}
    </div>
  );
}
