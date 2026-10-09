import { useEffect, useRef, useState } from "react";
import { ArrowsOutCardinal, CircleNotch, Pause, Play, Stop, WarningCircle, X } from "@phosphor-icons/react";
import { getBridge } from "./bridge";
import type { AppSnapshot } from "./types";
import { formatDuration } from "./format";
import { cx } from "./components/ui";

/**
 * 录制控制条
 */
export default function Controls() {
  const bridge = useRef(getBridge()).current;
  const [snapshot, setSnapshot] = useState<AppSnapshot | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    let unsubscribe: (() => void) | undefined;
    void (async () => {
      try {
        const initial = await bridge.getAppState();
        if (cancelled) return;
        setSnapshot(initial);
        const stopListening = await bridge.onAppState((next) => { if (!cancelled) setSnapshot(next); });
        if (cancelled) stopListening();
        else unsubscribe = stopListening;
      } catch (err) {
        if (!cancelled) setError(String(err));
      }
    })();
    return () => {
      cancelled = true;
      unsubscribe?.();
    };
  }, [bridge]);

  const run = async (action: () => Promise<void>, message: string) => {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (err) {
      setError(`${message}：${String(err)}`);
    } finally {
      setBusy(false);
    }
  };

  if (!snapshot) {
    return <div className="p-3 text-sm text-slate-500">正在载入…</div>;
  }

  const saving = snapshot.status === "saving";
  const paused = snapshot.status === "paused";
  const countdown = snapshot.countdown;

  return (
    <div className="p-1.5">
      <div className="flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2 shadow-sm">
        {countdown !== null ? (
          <>
            <span className="h-2.5 w-2.5 rounded-full bg-blue-600" />
            <span className="text-sm font-medium text-slate-700">即将开始录制</span>
            <span className="tabular-nums text-xl font-semibold text-blue-600" title="倒计时">
              {countdown}
            </span>
            <span className="mx-0.5 h-6 w-px bg-slate-200" />
            <button
              type="button"
              aria-label="取消倒计时"
              title="取消倒计时"
              disabled={busy}
              onClick={() => void run(() => bridge.cancelCountdown(), "取消失败")}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-sm font-medium text-slate-700 shadow-sm transition-colors duration-150 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40"
            >
              <X size={16} weight="bold" />
              取消
            </button>
          </>
        ) : (
          <>
            <span className="relative flex h-2.5 w-2.5">
              <span
                className={cx(
                  "h-2.5 w-2.5 rounded-full",
                  saving ? "bg-blue-500" : paused ? "bg-amber-500" : "bg-red-500",
                )}
              />
            </span>

            <span className="text-sm font-medium text-slate-700">
              {saving ? "正在保存" : paused ? "已暂停" : "录制中"}
            </span>

            <span className="tabular-nums text-sm font-semibold text-slate-900" title="有效录制时长">
              {formatDuration(snapshot.elapsedMs)}
            </span>

            <span className="mx-0.5 h-6 w-px bg-slate-200" />

            {saving ? (
              <span className="inline-flex items-center gap-1.5 px-1 text-sm text-slate-500">
                <CircleNotch size={14} />
                请稍候
              </span>
            ) : (
              <div className="flex items-center gap-2">
                {paused ? (
                  <button
                    type="button"
                    aria-label="继续录制"
                    title="继续录制"
                    disabled={busy}
                    onClick={() => void run(() => bridge.resumeRecording(), "继续失败")}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-sm font-medium text-white shadow-sm transition-colors duration-150 hover:bg-blue-700"
                  >
                    <Play size={16} weight="fill" />
                    继续
                  </button>
                ) : (
                  <button
                    type="button"
                    aria-label="暂停录制"
                    title="暂停录制"
                    disabled={busy || snapshot.status !== "recording"}
                    onClick={() => void run(() => bridge.pauseRecording(), "暂停失败")}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-sm font-medium text-slate-700 shadow-sm transition-colors duration-150 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    <Pause size={16} weight="fill" />
                    暂停
                  </button>
                )}
                {paused && snapshot.captureTarget.kind === "region" && (
                  <button
                    type="button"
                    aria-label="移动录制区域"
                    title="移动录制区域（大小不变）"
                    disabled={busy}
                    onClick={() => void run(() => bridge.openMoveRegion(), "打开移动选区失败")}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-sm font-medium text-slate-700 shadow-sm transition-colors duration-150 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    <ArrowsOutCardinal size={16} weight="bold" />
                    移动
                  </button>
                )}
                <button
                  type="button"
                  aria-label="停止并保存"
                  title="停止并保存"
                  disabled={busy}
                  onClick={() => void run(() => bridge.stopRecording(), "停止失败")}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-red-600 px-3 py-1.5 text-sm font-medium text-white shadow-sm transition-colors duration-150 hover:bg-red-700 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <Stop size={16} weight="fill" />
                  停止
                </button>
              </div>
            )}
          </>
        )}
      </div>

      {(error || snapshot.recordingWarning) && (
        <div
          role="alert"
          className="mt-2 flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-1.5 text-xs text-red-700 shadow-sm"
        >
          <WarningCircle size={14} weight="bold" />
          {error ?? snapshot.recordingWarning}
        </div>
      )}
    </div>
  );
}
