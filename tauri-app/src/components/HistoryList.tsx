import { useEffect, useMemo, useRef, useState } from "react";
import { Check, Copy, Crosshair, FilmStrip, FolderOpen, MagnifyingGlass, Scissors, Trash, X } from "@phosphor-icons/react";
import type { HistoryEntry } from "../types";
import { PAGE_SIZE, pageSlice } from "../paging";
import { baseName, formatBytes, formatDateTime, formatDuration, formatFriendlyDateTime } from "../format";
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
  onExportVideo,
  conversionDisabled,
  searchQuery,
  onClearSearch,
  onStartSelect,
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
  onExportVideo: (entry: HistoryEntry) => void;
  conversionDisabled: boolean;
  searchQuery?: string;
  onClearSearch?: () => void;
  onStartSelect?: () => void;
}) {
  const [visible, setVisible] = useState(PAGE_SIZE);
  const [thumbs, setThumbs] = useState<Record<string, string | null>>({});
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const requested = useRef(new Set<string>());
  const menuRefs = useRef(new Map<string, HistoryMenuHandle>());
  const page = useMemo(() => pageSlice(entries, visible), [entries, visible]);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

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
    if (searchQuery) {
      return (
        <div className="grid place-items-center py-20 text-center">
          <div className="grid h-12 w-12 place-items-center rounded-xl bg-[var(--surface-subtle)] text-[var(--text-tertiary)]">
            <MagnifyingGlass size={22} />
          </div>
          <p className="mt-3.5 text-[13px] font-medium text-[var(--text-primary)]">未找到匹配的录制</p>
          <p className="mt-1 text-xs text-[var(--text-tertiary)]">没有包含“{searchQuery}”的文件。</p>
          {onClearSearch && (
            <button type="button" onClick={onClearSearch} className="btn btn-secondary mt-4">
              清空搜索
            </button>
          )}
        </div>
      );
    }

    return (
      <div className="grid place-items-center py-20 text-center">
        <div className="grid h-12 w-12 place-items-center rounded-xl bg-[var(--surface-subtle)] text-[var(--text-tertiary)]">
          <Crosshair size={22} />
        </div>
        <p className="mt-3.5 text-[13px] font-medium text-[var(--text-primary)]">还没有录制的 GIF</p>
        <p className="mt-1 max-w-xs text-xs leading-5 text-[var(--text-tertiary)]">
          选择录制区域后点击“开始录制”，完成的文件会自动出现在这里。
        </p>
        {onStartSelect && (
          <button
            type="button"
            disabled={busy}
            onClick={onStartSelect}
            className="btn btn-secondary accent-text mt-4"
          >
            <Crosshair size={14} />
            选择区域开始录制
          </button>
        )}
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
    if (clean) void onRename(id, clean);
  };

  return (
    <div>
      <ul>
        {page.items.map((entry) => {
          const source = entry.thumbnail ?? thumbs[`${entry.id}:${entry.createdAt}:${entry.bytes}`] ?? null;
          return (
            <li
              key={entry.id}
              className="history-item"
              onContextMenu={(event) => {
                event.preventDefault();
                menuRefs.current.get(entry.id)?.openAt(event.clientX, event.clientY);
              }}
            >
              <button
                type="button"
                onClick={() => onPreview(entry)}
                title={`预览 ${entry.name}`}
                className="history-thumb"
              >
                {source ? (
                  <img src={source} alt="" className="h-full w-full object-contain" />
                ) : (
                  <span className="grid h-full w-full place-items-center text-[var(--text-disabled)]">
                    <FilmStrip size={20} />
                  </span>
                )}
                <span className="history-duration">{formatDuration(entry.durationMs)}</span>
              </button>

              <div className="history-info">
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
                      className="history-rename-input h-[26px] min-w-0 flex-1 rounded-[5px] border border-[var(--accent-border)] bg-white px-2 text-[13px] text-[var(--text-primary)] shadow-[0_0_0_2px_rgba(46,91,216,.12)]"
                    />
                    <IconButton label="保存名称" onClick={() => commitEdit(entry.id)}>
                      <Check size={15} weight="bold" />
                    </IconButton>
                    <IconButton label="取消改名" onClick={() => setEditingId(null)}>
                      <X size={15} weight="bold" />
                    </IconButton>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => startEdit(entry)}
                    title={`点击重命名 ${entry.name}`}
                    className="history-name"
                  >
                    {entry.name}
                  </button>
                )}

                <div className="history-sub">
                  <span title={formatDateTime(entry.createdAt)}>{formatFriendlyDateTime(entry.createdAt)}</span>
                  <span className="dot" aria-hidden />
                  <span>{formatBytes(entry.bytes)}</span>
                </div>
              </div>

              <div className="history-actions">
                <button
                  type="button"
                  aria-label={`复制 GIF 文件 ${entry.name}`}
                  title="复制 GIF 文件"
                  disabled={busy}
                  onClick={() => void onCopyFile(entry.id)}
                  className="history-act primary"
                >
                  <Copy size={14} />
                  <span>复制</span>
                </button>
                <button
                  type="button"
                  aria-label={`剪辑 ${entry.name}`}
                  title="剪辑"
                  disabled={busy}
                  onClick={() => onTrim(entry)}
                  className="history-act icon"
                >
                  <Scissors size={14} />
                </button>
                <button
                  type="button"
                  aria-label={`在文件夹中显示 ${entry.name}`}
                  title="在文件夹中显示"
                  disabled={busy}
                  onClick={() => void onReveal(entry.id)}
                  className="history-act icon"
                >
                  <FolderOpen size={14} />
                </button>
                <HistoryActionsMenu
                  ref={(el) => {
                    if (el) menuRefs.current.set(entry.id, el);
                    else menuRefs.current.delete(entry.id);
                  }}
                  entry={entry}
                  busy={busy}
                  onPreview={() => onPreview(entry)}
                  onTrim={() => onTrim(entry)}
                  onExportVideo={() => onExportVideo(entry)}
                  conversionDisabled={conversionDisabled}
                  onRename={async () => startEdit(entry)}
                  onCopyPath={() => onCopyPath(entry.id)}
                  onReveal={() => onReveal(entry.id)}
                  onOpen={() => onOpen(entry.id)}
                  onDelete={() => onDelete(entry.id)}
                />
                <span className="act-sep" aria-hidden />
                <button
                  type="button"
                  aria-label={`删除 ${entry.name}（移至回收站）`}
                  title="移至回收站"
                  disabled={busy}
                  onClick={() => void onDelete(entry.id)}
                  className="history-act icon danger"
                >
                  <Trash size={14} />
                </button>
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
            className="btn btn-secondary h-[34px] w-full text-[var(--text-secondary)]"
          >
            加载更多（剩余 {page.remaining} 条）
          </button>
        </div>
      )}
    </div>
  );
}
