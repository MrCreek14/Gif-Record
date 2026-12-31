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
  const working = useRef(false);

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
    if (working.current) return;
    working.current = true;
    const busyTimer = window.setTimeout(() => setBusy(true), 180);
    setError(null);
    try {
      await action();
    } catch (err) {
      setError(`${message}：${String(err)}`);
    } finally {
      window.clearTimeout(busyTimer);
      working.current = false;
      setBusy(false);
    }
  };

  if (!snapshot) {
    return <div className="p-3 text-sm text-slate-500">{error ?? "正在载入…"}</div>;
  }

  const saving = snapshot.status === "saving";
  const paused = snapshot.status === "paused";
  const countdown = snapshot.countdown;

  return (
    <div className="p-1.5">
      {error && !snapshot.recordingWarning ? (
        <div
          role="alert"
          className="flex h-[50px] items-center gap-2 rounded-[8px] border border-[#F1C5C6] bg-[#FCEDED] px-3 text-xs text-[var(--danger)] shadow-[0_1px_4px_rgba(20,28,45,.10)]"
        >
          <WarningCircle size={15} weight="bold" className="shrink-0" />
          <span className="min-w-0 flex-1 truncate" title={error}>{error}</span>
          <button
            type="button"
            onClick={() => setError(null)}
            className="secondary-button h-7 shrink-0 px-2.5 text-xs"
          >
            知道了
          </button>
        </div>
      ) : (
        <div className="flex items-center gap-2 rounded-[8px] border border-[var(--border-control)] bg-white px-3 py-2 shadow-[0_1px_4px_rgba(20,28,45,.10)]">
        {countdown !== null ? (
          <>
            <span className="h-2.5 w-2.5 rounded-full bg-[var(--accent)]" />
            <span className="text-[13px] font-medium text-[var(--text-primary)]">即将开始录制</span>
            <span className="tabular-nums text-xl font-semibold text-[var(--accent)]" title="倒计时">
              {countdown}
            </span>
            <span className="mx-0.5 h-5 w-px bg-[var(--border-subtle)]" />
            <button
              type="button"
              aria-label="取消倒计时"
              title="取消倒计时"
              disabled={busy}
              onClick={() => void run(() => bridge.cancelCountdown(), "取消失败")}
              className="secondary-button !h-8"
            >
              <X size={14} weight="bold" />
              取消
            </button>
          </>
        ) : (
          <>
            <span className="relative flex h-2.5 w-2.5">
              <span
                className={cx(
                  "h-2.5 w-2.5 rounded-full",
                  saving ? "bg-[var(--accent)]" : paused ? "bg-[#D69E2E]" : "bg-[var(--record)]",
                )}
              />
            </span>

            <span className="text-[13px] font-medium text-[var(--text-secondary)]">
              {saving ? "正在保存" : paused ? "已暂停" : "录制中"}
            </span>

            <span className="mono tabular-nums text-[13px] font-semibold text-[var(--text-primary)]" title="有效录制时长">
              {formatDuration(snapshot.elapsedMs)}
            </span>

            <span className="mx-0.5 h-5 w-px bg-[var(--border-subtle)]" />

            {saving ? (
              <span className="inline-flex items-center gap-1.5 px-1 text-[13px] text-[var(--text-tertiary)]">
                <CircleNotch size={14} />
                请稍候
              </span>
            ) : (
              <div className="flex items-center gap-1.5">
                {paused ? (
                  <button
                    type="button"
                    aria-label="继续录制"
                    title="继续录制"
                    disabled={busy}
                    onClick={() => void run(() => bridge.resumeRecording(), "继续失败")}
                    className="primary-button !h-8"
                  >
                    <Play size={14} weight="fill" />
                    继续
                  </button>
                ) : (
                  <button
                    type="button"
                    aria-label="暂停录制"
                    title="暂停录制"
                    disabled={busy || snapshot.status !== "recording"}
                    onClick={() => void run(() => bridge.pauseRecording(), "暂停失败")}
                    className="secondary-button !h-8"
                  >
                    <Pause size={14} weight="fill" />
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
                    className="secondary-button !h-8"
                  >
                    <ArrowsOutCardinal size={14} weight="bold" />
                    移动
                  </button>
                )}
                <button
                  type="button"
                  aria-label="停止并保存"
                  title="停止并保存"
                  disabled={busy}
                  onClick={() => void run(() => bridge.stopRecording(), "停止失败")}
                  className="inline-flex h-8 items-center gap-1.5 rounded-[6px] bg-[var(--record)] px-3 text-xs font-medium text-white shadow-sm transition-colors duration-150 hover:bg-[var(--danger)] disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <Stop size={14} weight="fill" />
                  停止
                </button>
              </div>
            )}
          </>
        )}
        </div>
      )}

      {snapshot.recordingWarning && (
        <div
          role="alert"
          className="mt-2 flex items-center gap-2 rounded-[6px] border border-[#F1C5C6] bg-[#FCEDED] px-3 py-1.5 text-xs text-[var(--danger)] shadow-sm"
        >
          <WarningCircle size={14} weight="bold" />
          {error ?? snapshot.recordingWarning}
        </div>
      )}
    </div>
  );
}
