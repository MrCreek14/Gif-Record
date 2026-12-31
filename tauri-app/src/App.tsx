import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ArrowsDownUp, Check, FilmStrip, FolderOpen, MagnifyingGlass, WarningCircle, X } from "@phosphor-icons/react";
import { getBridge } from "./bridge";
import { usePresence } from "./usePresence";
import type { AppSnapshot, CaptureSources, CaptureTarget, HistoryEntry } from "./types";
import { deriveControlState } from "./state";
import { formatBytes } from "./format";
import { historyBytes } from "./recording";
import { HistoryList } from "./components/HistoryList";
import { GifTrimmer } from "./components/GifTrimmer";
import { RecordSettings } from "./components/RecordSettings";
import { TitleBar } from "./components/TitleBar";
import { WorkbenchFooter } from "./components/WorkbenchFooter";
import { RecordingPreview } from "./components/RecordingPreview";
import { SettingsDialog, CloseDialog } from "./components/AppDialogs";
import { ConversionDialog, type ConversionInput } from "./components/ConversionDialog";
import { cx } from "./components/ui";

type SortMode = "newest" | "largest" | "longest" | "oldest";
const SORT_ORDER: readonly SortMode[] = ["newest", "largest", "longest", "oldest"];
const SORT_LABELS: Record<SortMode, string> = {
  newest: "最新优先",
  largest: "体积最大",
  longest: "时长最长",
  oldest: "最早优先",
};

export default function App() {
  const bridge = useMemo(() => getBridge(), []);
  const [snapshot, setSnapshot] = useState<AppSnapshot | null>(null);
  const [sources, setSources] = useState<CaptureSources>({ windows: [], displays: [] });
  const [mode, setMode] = useState<CaptureTarget["kind"]>("region");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [preview, setPreview] = useState<HistoryEntry | null>(null);
  const [trimEntry, setTrimEntry] = useState<HistoryEntry | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [conversion, setConversion] = useState<ConversionInput | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [sortBy, setSortBy] = useState<SortMode>("newest");
  const [sortOpen, setSortOpen] = useState(false);
  const [sortPos, setSortPos] = useState({ top: 0, left: 0 });
  const sortTriggerRef = useRef<HTMLButtonElement>(null);
  const sortMenuRef = useRef<HTMLDivElement>(null);
  const sortPresent = usePresence(sortOpen);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const snapshotRef = useRef(snapshot);
  const working = useRef(false);
  snapshotRef.current = snapshot;

  useEffect(() => {
    let cancelled = false;
    let unsubscribe: (() => void) | undefined;
    void (async () => {
      try {
        const stop = await bridge.onAppState((next) => {
          if (!cancelled) {
            const targetChanged = snapshotRef.current?.captureTarget.kind !== next.captureTarget.kind;
            snapshotRef.current = next;
            setSnapshot(next);
            if (targetChanged) setMode(next.captureTarget.kind);
          }
        });
        if (cancelled) {
          stop();
          return;
        }
        unsubscribe = stop;
        const [initial, catalog] = await Promise.all([bridge.getAppState(), bridge.getCaptureSources()]);
        if (!cancelled) {
          const isUiCheck = new URLSearchParams(window.location.search).has("ui-check");
          const initialMode =
            !isUiCheck && initial.captureTarget.kind === "region" && !initial.region && initial.status === "idle"
              ? "window"
              : initial.captureTarget.kind;
          snapshotRef.current = initial;
          setSnapshot(initial);
          setSources(catalog);
          setMode(initialMode);
        }
      } catch (error) {
        if (!cancelled) setNotice(String(error));
      }
    })();
    return () => {
      cancelled = true;
      unsubscribe?.();
    };
  }, [bridge]);

  useEffect(() => {
    if (!feedback) return;
    const timer = setTimeout(() => setFeedback(null), 2500);
    return () => clearTimeout(timer);
  }, [feedback]);

  useEffect(() => {
    if (searchOpen) searchInputRef.current?.focus();
  }, [searchOpen]);

  useEffect(() => {
    if (!sortOpen) return;
    const active =
      sortMenuRef.current?.querySelector<HTMLButtonElement>("button[aria-checked='true']") ??
      sortMenuRef.current?.querySelector<HTMLButtonElement>("button");
    active?.focus();
    const close = (event: Event) => {
      if (event instanceof KeyboardEvent && event.key !== "Escape") return;
      if (
        event.type === "pointerdown" &&
        (sortMenuRef.current?.contains(event.target as Node) ||
          sortTriggerRef.current?.contains(event.target as Node))
      ) {
        return;
      }
      setSortOpen(false);
      if (event.type === "keydown") {
        event.preventDefault();
        sortTriggerRef.current?.focus();
      }
    };
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", close);
    window.addEventListener("resize", close);
    window.addEventListener("scroll", close, true);
    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("keydown", close);
      window.removeEventListener("resize", close);
      window.removeEventListener("scroll", close, true);
    };
  }, [sortOpen]);

  const guarded = useCallback(async (action: () => Promise<void>, message: string) => {
    if (working.current) return;
    working.current = true;
    const busyTimer = window.setTimeout(() => setBusy(true), 180);
    setNotice(null);
    try {
      await action();
    } catch (error) {
      setNotice(`${message}：${String(error)}`);
    } finally {
      window.clearTimeout(busyTimer);
      working.current = false;
      setBusy(false);
    }
  }, []);

  const refresh = useCallback(
    () => guarded(async () => setSources(await bridge.getCaptureSources()), "刷新来源失败"),
    [bridge, guarded],
  );

  const select = () =>
    guarded(
      () => bridge.selectRegion(false, snapshotRef.current?.fps, snapshotRef.current?.recordingOptions),
      "选择区域失败",
    );

  const start = () =>
    guarded(async () => {
      const current = snapshotRef.current;
      if (!current) return;
      if (current.captureTarget.kind === "region" && !current.region) {
        await bridge.selectRegion(true, current.fps, current.recordingOptions);
      } else {
        await bridge.prepareRecording(current.fps, current.outputDir, current.recordingOptions);
      }
    }, "开始录制失败");

  const closePreview = useCallback(() => setPreview(null), []);
  const thumbnail = useCallback((id: string) => bridge.getHistoryThumbnail(id), [bridge]);

  const displayedHistory = useMemo(() => {
    const raw = snapshot?.history ?? [];
    const trimmed = query.trim().toLowerCase();
    const filtered = trimmed ? raw.filter((item) => item.name.toLowerCase().includes(trimmed)) : raw;
    if (sortBy === "newest") return filtered;
    const copy = [...filtered];
    if (sortBy === "largest") copy.sort((a, b) => b.bytes - a.bytes);
    else if (sortBy === "longest") copy.sort((a, b) => b.durationMs - a.durationMs);
    else if (sortBy === "oldest") copy.reverse();
    return copy;
  }, [snapshot?.history, query, sortBy]);

  const toggleSortMenu = () => {
    if (sortOpen) {
      setSortOpen(false);
      return;
    }
    const rect = sortTriggerRef.current?.getBoundingClientRect();
    if (!rect) return;
    const width = 148;
    const left = Math.max(8, Math.min(rect.right - width, window.innerWidth - width - 8));
    setSortPos({ top: rect.bottom + 6, left });
    setSortOpen(true);
  };

  const clearSearch = useCallback(() => {
    setQuery("");
    setSearchOpen(false);
  }, []);

  const controls = snapshot ? deriveControlState(snapshot) : null;
  const locked = busy || !!controls?.locked || snapshot?.status === "recording" || snapshot?.status === "paused";
  const conversionDisabled = locked || bridge.isPreview || conversion !== null;
  const error = notice ?? snapshot?.error;
  const alertText = error ?? snapshot?.recordingWarning ?? snapshot?.shortcutWarning;

  return (
    <div className="workbench-shell">
      <TitleBar
        snapshot={snapshot}
        isPreview={bridge.isPreview}
        onSettings={() => setSettingsOpen(true)}
        onMinimize={() => void guarded(() => bridge.minimizeMain(), "最小化失败")}
        onClose={() => void guarded(() => bridge.requestMainClose(), "关闭失败")}
      />

      {snapshot && controls ? (
        <div className="workbench-body">
          <RecordSettings
            snapshot={snapshot}
            controls={controls}
            sources={sources}
            mode={mode}
            onModeChange={setMode}
            busy={busy}
            onTargetChange={(target) => guarded(() => bridge.setCaptureTarget(target), "选择来源失败")}
            onRefresh={refresh}
            onOptionsChange={(options) => guarded(() => bridge.setRecordingOptions(options), "更改参数失败")}
            onSelectRegion={() => void select()}
            onStart={() => void start()}
            onUseLastRegion={() =>
              void guarded(() => bridge.useLastRegion(snapshot.fps, snapshot.recordingOptions), "使用上次区域失败")
            }
            onPause={() => void guarded(() => bridge.pauseRecording(), "暂停失败")}
            onResume={() => void guarded(() => bridge.resumeRecording(), "继续失败")}
            onStop={() => void guarded(() => bridge.stopRecording(), "保存失败")}
            onCancel={() => void guarded(() => bridge.cancelCountdown(), "取消失败")}
            onMove={() => void guarded(() => bridge.openMoveRegion(), "移动失败")}
          />

          <main className="workbench-main">
            <div className={cx("main-toolbar", (searchOpen || query) && "is-searching")}>
              <h2>最近录制</h2>
              <span className="count-badge">{snapshot.history.length}</span>
              <span className="meta">
                {query.trim() && displayedHistory.length !== snapshot.history.length
                  ? `匹配 ${displayedHistory.length} / ${snapshot.history.length}`
                  : `共 ${formatBytes(historyBytes(snapshot.history))}`}
              </span>

              {searchOpen || query ? (
                <div className="toolbar-search ml-auto">
                  <MagnifyingGlass size={13} className="shrink-0 text-[var(--text-tertiary)]" />
                  <input
                    ref={searchInputRef}
                    type="text"
                    aria-label="搜索录制文件"
                    placeholder="搜索文件名…"
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === "Escape") clearSearch();
                    }}
                  />
                  <button
                    type="button"
                    aria-label="清空搜索"
                    onClick={clearSearch}
                    className="grid h-4 w-4 place-items-center rounded text-[var(--text-tertiary)] hover:text-[var(--text-primary)]"
                  >
                    <X size={12} />
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  aria-label="搜索"
                  title="搜索"
                  onClick={() => setSearchOpen(true)}
                  className="icon-btn ml-auto"
                >
                  <MagnifyingGlass size={15} />
                </button>
              )}

              <button
                ref={sortTriggerRef}
                type="button"
                aria-haspopup="menu"
                aria-expanded={sortOpen}
                aria-label={`排序：${SORT_LABELS[sortBy]}`}
                title={`排序：${SORT_LABELS[sortBy]}`}
                onClick={toggleSortMenu}
                className={cx("icon-btn", (sortOpen || sortBy !== "newest") && "is-active")}
              >
                <ArrowsDownUp size={15} />
              </button>

              <span className="v-sep" />

              <button
                type="button"
                disabled={conversionDisabled}
                onClick={() =>
                  void guarded(async () => {
                    const source = await bridge.pickConversionVideo();
                    if (source) setConversion({ kind: "video", source, outputDir: snapshot.outputDir });
                  }, "选择视频失败")
                }
                className="btn btn-secondary"
              >
                <FilmStrip size={14} />
                视频转 GIF
              </button>

              <button
                type="button"
                onClick={() => void guarded(() => bridge.openOutputDir(), "打开目录失败")}
                className="btn btn-secondary"
              >
                <FolderOpen size={14} />
                打开目录
              </button>
            </div>

            {alertText && (
              <div
                role="alert"
                className="mx-4 mb-2 flex shrink-0 items-start gap-2 rounded-[8px] border border-[#E9D7B2] bg-[#FCF7EC] px-3 py-2 text-xs leading-5 text-[#7A5214]"
              >
                <WarningCircle size={16} className="mt-0.5 shrink-0 text-[var(--warning)]" />
                <span className="min-w-0 break-words">{alertText}</span>
                {notice && (
                  <button
                    type="button"
                    aria-label="收起提示"
                    onClick={() => setNotice(null)}
                    className="ml-auto shrink-0 font-medium text-[#7A5214] hover:underline"
                  >
                    收起
                  </button>
                )}
              </div>
            )}

            <div className="history-list">
              <HistoryList
                entries={displayedHistory}
                busy={busy}
                searchQuery={query.trim()}
                onClearSearch={clearSearch}
                onStartSelect={() => void select()}
                onPreview={setPreview}
                onThumbnail={thumbnail}
                onOpen={(id) => guarded(() => bridge.openRecording(id), "打开失败")}
                onReveal={(id) => guarded(() => bridge.revealRecording(id), "定位失败")}
                onDelete={(id) => guarded(() => bridge.deleteRecording(id), "删除失败")}
                onRename={(id, name) => guarded(() => bridge.renameRecording(id, name), "重命名失败")}
                onCopyPath={(id) =>
                  guarded(async () => {
                    await bridge.copyRecordingPath(id);
                    setFeedback("文件路径已复制");
                  }, "复制失败")
                }
                onCopyFile={(id) =>
                  guarded(async () => {
                    await bridge.copyRecordingFile(id);
                    setFeedback("GIF 文件已复制，可粘贴到目标位置");
                  }, "复制失败")
                }
                onTrim={setTrimEntry}
                onExportVideo={(source) => setConversion({ kind: "gif", source })}
                conversionDisabled={conversionDisabled}
              />
            </div>
          </main>
        </div>
      ) : (
        <div className="grid place-items-center bg-[var(--surface-sidebar)] text-sm text-[var(--text-tertiary)]">
          {notice ?? "正在载入工作台…"}
        </div>
      )}

      <WorkbenchFooter
        outputDir={snapshot?.outputDir ?? ""}
        busy={locked}
        onChangeDirectory={() =>
          guarded(async () => {
            await bridge.chooseOutputDir();
          }, "更改目录失败")
        }
        onOpenDirectory={() => guarded(() => bridge.openOutputDir(), "打开目录失败")}
      />

      {feedback && (
        <div
          role="status"
          className="fixed bottom-10 left-1/2 z-[90] -translate-x-1/2 rounded-full border border-[var(--border-subtle)] bg-white px-4 py-1.5 text-xs font-medium text-[var(--text-primary)] shadow-[var(--shadow-popover)]"
        >
          {feedback}
        </div>
      )}

      {sortPresent &&
        createPortal(
          <div
            ref={sortMenuRef}
            role="menu"
            aria-label="排序方式"
            aria-hidden={!sortOpen || undefined}
            data-state={sortOpen ? "open" : "closed"}
            data-side="bottom"
            className="history-menu fixed z-[70] w-[148px] p-1"
            style={{ top: sortPos.top, left: sortPos.left }}
            onKeyDown={(event) => {
              if (event.key === "Tab") {
                setSortOpen(false);
                sortTriggerRef.current?.focus();
                return;
              }
              if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
              event.preventDefault();
              const buttons = Array.from(sortMenuRef.current!.querySelectorAll<HTMLButtonElement>("button"));
              const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
              const next =
                event.key === "Home"
                  ? 0
                  : event.key === "End"
                    ? buttons.length - 1
                    : (index + (event.key === "ArrowDown" ? 1 : -1) + buttons.length) % buttons.length;
              buttons[next]?.focus();
            }}
          >
            {SORT_ORDER.map((item) => {
              const active = item === sortBy;
              return (
                <button
                  key={item}
                  type="button"
                  role="menuitemradio"
                  aria-checked={active}
                  tabIndex={sortOpen ? 0 : -1}
                  onClick={() => {
                    setSortBy(item);
                    setSortOpen(false);
                    sortTriggerRef.current?.focus();
                  }}
                  className={cx(
                    "history-menu-item flex w-full items-center gap-2 px-2.5 py-2 text-left text-xs",
                    active && "font-medium text-[var(--accent)]",
                  )}
                >
                  <span>{SORT_LABELS[item]}</span>
                  {active && <Check size={14} weight="bold" className="ml-auto text-[var(--accent)]" />}
                </button>
              );
            })}
          </div>,
          document.body,
        )}

      <RecordingPreview
        entry={preview}
        bridge={bridge}
        onClose={closePreview}
        onTrim={(target) => {
          setPreview(null);
          setTrimEntry(target);
        }}
      />
      <GifTrimmer
        entry={trimEntry}
        bridge={bridge}
        onClose={() => setTrimEntry(null)}
        onSaved={(saved) => setFeedback(`已保存 ${saved.name}`)}
      />
      {snapshot && settingsOpen && !snapshot.closeRequested && (
        <SettingsDialog
          preferences={snapshot.appPreferences}
          onSave={(value) => bridge.setAppPreferences(value)}
          onClose={() => setSettingsOpen(false)}
        />
      )}
      {conversion && (
        <ConversionDialog
          input={conversion}
          bridge={bridge}
          suspended={!!snapshot?.closeRequested}
          onClose={() => setConversion(null)}
        />
      )}
      {snapshot?.closeRequested && (
        <CloseDialog
          onChoose={(action, remember) => bridge.resolveMainClose(action, remember)}
          recording={locked}
        />
      )}
    </div>
  );
}
