import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { FolderOpen, WarningCircle } from "@phosphor-icons/react";
import { getBridge } from "./bridge";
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
import { Panel } from "./components/ui";
import { SettingsDialog, CloseDialog } from "./components/AppDialogs";

export default function App() {
  const bridge = useMemo(() => getBridge(), []);
  const [snapshot, setSnapshot] = useState<AppSnapshot | null>(null);
  const [sources, setSources] = useState<CaptureSources>({ windows: [], displays: [] });
  const [mode, setMode] = useState<CaptureTarget["kind"]>("region");
  const [busy, setBusy] = useState(false), [notice, setNotice] = useState<string | null>(null), [feedback, setFeedback] = useState<string | null>(null);
  const [preview, setPreview] = useState<HistoryEntry | null>(null);
  const [trimEntry, setTrimEntry] = useState<HistoryEntry | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const snapshotRef = useRef(snapshot), working = useRef(false);
  snapshotRef.current = snapshot;
  useEffect(() => {
    let cancelled = false, unsubscribe: (() => void) | undefined;
    void (async () => {
      try {
        const stop = await bridge.onAppState(next => { if (!cancelled) { snapshotRef.current = next; setSnapshot(next); } });
        if (cancelled) { stop(); return; } unsubscribe = stop;
        const initial = await bridge.getAppState(); if (!cancelled) { snapshotRef.current = initial; setSnapshot(initial); setMode(initial.captureTarget.kind); }
        const catalog = await bridge.getCaptureSources(); if (!cancelled) setSources(catalog);
      } catch (error) { if (!cancelled) setNotice(String(error)); }
    })();
    return () => { cancelled = true; unsubscribe?.(); };
  }, [bridge]);
  useEffect(() => { if (snapshot) setMode(snapshot.captureTarget.kind); }, [snapshot?.captureTarget.kind]);
  useEffect(() => { if (!feedback) return; const timer = setTimeout(() => setFeedback(null), 2500); return () => clearTimeout(timer); }, [feedback]);
  const guarded = useCallback(async (action: () => Promise<void>, message: string) => {
    if (working.current) return; working.current = true; setBusy(true); setNotice(null);
    try { await action(); } catch (error) { setNotice(`${message}：${String(error)}`); } finally { working.current = false; setBusy(false); }
  }, []);
  const refresh = useCallback(() => guarded(async () => setSources(await bridge.getCaptureSources()), "刷新来源失败"), [bridge, guarded]);
  const select = () => guarded(() => bridge.selectRegion(false, snapshotRef.current?.fps, snapshotRef.current?.recordingOptions), "选择区域失败");
  const start = () => guarded(async () => {
    const current = snapshotRef.current; if (!current) return;
    if (current.captureTarget.kind === "region" && !current.region) await bridge.selectRegion(true, current.fps, current.recordingOptions);
    else await bridge.prepareRecording(current.fps, current.outputDir, current.recordingOptions);
  }, "开始录制失败");
  const closePreview = useCallback(() => setPreview(null), []);
  const thumbnail = useCallback((id: string) => bridge.getHistoryThumbnail(id), [bridge]);
  const controls = snapshot ? deriveControlState(snapshot) : null;
  const locked = busy || !!controls?.locked || snapshot?.status === "recording" || snapshot?.status === "paused";
  const error = notice ?? snapshot?.error;
  return <div className="flex h-full min-h-0 flex-col bg-slate-50 text-slate-800">
    <TitleBar snapshot={snapshot} isPreview={bridge.isPreview} onSettings={() => setSettingsOpen(true)}
      onMinimize={() => void guarded(() => bridge.minimizeMain(), "最小化失败")}
      onClose={() => void guarded(() => bridge.requestMainClose(), "关闭失败")} />
    {snapshot && controls ? <>
      <div className="flex min-h-0 flex-1 flex-col gap-3 p-5">
        {(error || snapshot.shortcutWarning || snapshot.recordingWarning) && <div role="alert" className="flex shrink-0 items-start gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs leading-5 text-slate-700">
          <WarningCircle size={17} className="mt-0.5 shrink-0 text-amber-600" />
          <span className="break-words">{error ?? snapshot.recordingWarning ?? snapshot.shortcutWarning}</span>{notice && <button
            aria-label="收起提示"
            onClick={() => setNotice(null)}
            className="ml-auto shrink-0 text-slate-500">收起</button>}</div>}
        <main className="workbench-main min-h-0 flex-1">
          <RecordSettings
            snapshot={snapshot}
            controls={controls}
            sources={sources}
            mode={mode}
            onModeChange={setMode}
            busy={busy}
            onTargetChange={target => guarded(() => bridge.setCaptureTarget(target), "选择来源失败")}
            onRefresh={refresh}
            onOptionsChange={options => guarded(() => bridge.setRecordingOptions(options), "更改参数失败")}
            onSelectRegion={() => void select()}
            onStart={() => void start()}
            onUseLastRegion={() => void guarded(() => bridge.useLastRegion(snapshot.fps, snapshot.recordingOptions), "使用上次区域失败")}
            onPause={() => void guarded(() => bridge.pauseRecording(), "暂停失败")}
            onResume={() => void guarded(() => bridge.resumeRecording(), "继续失败")}
            onStop={() => void guarded(() => bridge.stopRecording(), "保存失败")}
            onCancel={() => void guarded(() => bridge.cancelCountdown(), "取消失败")}
            onMove={() => void guarded(() => bridge.openMoveRegion(), "移动失败")} />
          <Panel
            title={`最近录制  ${snapshot.history.length}`}
            action={<button className="flex items-center gap-1.5 text-xs font-medium text-blue-600 hover:text-blue-700" onClick={() => void guarded(() => bridge.openOutputDir(), "打开目录失败")}>
              <FolderOpen size={16} />打开目录</button>}
            bodyClassName="!p-0 flex min-h-0 flex-col">
            <div className="min-h-0 flex-1 overflow-y-auto p-4">
              <p className="mb-3 text-xs leading-5 text-slate-500">点击缩略图预览，点击名称重命名；删除的文件会移至回收站。</p>
              <HistoryList
                entries={snapshot.history}
                busy={busy}
                onPreview={setPreview}
                onThumbnail={thumbnail}
                onOpen={id => guarded(() => bridge.openRecording(id), "打开失败")}
                onReveal={id => guarded(() => bridge.revealRecording(id), "定位失败")}
                onDelete={id => guarded(() => bridge.deleteRecording(id), "删除失败")}
                onRename={(id, name) => guarded(() => bridge.renameRecording(id, name), "重命名失败")}
                onCopyPath={id => guarded(async () => { await bridge.copyRecordingPath(id); setFeedback("文件路径已复制"); }, "复制失败")}
                onCopyFile={id => guarded(async () => { await bridge.copyRecordingFile(id); setFeedback("GIF 文件已复制，可粘贴到目标位置"); }, "复制失败")}
                onTrim={setTrimEntry} />
            </div>
            <div className="flex shrink-0 items-center justify-between border-t border-slate-100 px-4 py-3 text-xs text-slate-500">
              <span>记录文件共 {formatBytes(historyBytes(snapshot.history))}</span>
              <span>本地保存</span>
            </div>
          </Panel>
        </main>
      </div>
      <WorkbenchFooter
        outputDir={snapshot.outputDir}
        busy={locked}
        onChangeDirectory={() => guarded(async () => { await bridge.chooseOutputDir(); }, "更改目录失败")}
        onOpenDirectory={() => guarded(() => bridge.openOutputDir(), "打开目录失败")} />
    </> : <div className="grid flex-1 place-items-center text-sm text-slate-500">{notice ?? "正在载入工作台…"}</div>}
    {feedback && <div role="status" className="fixed bottom-20 left-1/2 z-[90] -translate-x-1/2 rounded-lg border border-slate-200 bg-white px-4 py-2 text-sm text-slate-700 shadow-sm">{feedback}</div>}
    <RecordingPreview
      entry={preview}
      bridge={bridge}
      onClose={closePreview}
      onTrim={target => { setPreview(null); setTrimEntry(target); }} />
    <GifTrimmer
      entry={trimEntry}
      bridge={bridge}
      onClose={() => setTrimEntry(null)}
      onSaved={(saved) => setFeedback(`已保存 ${saved.name}`)} />
    {snapshot && settingsOpen && !snapshot.closeRequested && <SettingsDialog preferences={snapshot.appPreferences} onSave={value => bridge.setAppPreferences(value)} onClose={() => setSettingsOpen(false)} />}
    {snapshot?.closeRequested && <CloseDialog onChoose={(action, remember) => bridge.resolveMainClose(action, remember)} recording={locked} />}
  </div>;
}
