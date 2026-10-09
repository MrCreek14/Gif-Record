import { useEffect, useRef, useState } from "react";
import { getBridge } from "../bridge";
import type { AppStatus } from "../types";
import { cx } from "./ui";

/**
 * 录制范围边框，仅画在选区外侧，不拦截鼠标
 */
export default function RecordingFrame() {
  const bridge = useRef(getBridge()).current;
  const [status, setStatus] = useState<AppStatus>("recording");
  const [countdown, setCountdown] = useState<number | null>(null);

  useEffect(() => {
    let cancelled = false;
    let unsubscribe: (() => void) | undefined;
    void (async () => {
      try {
        const initial = await bridge.getAppState();
        if (cancelled) return;
        setStatus(initial.status);
        setCountdown(initial.countdown);
        const stopListening = await bridge.onAppState((next) => {
          if (cancelled) return;
          setStatus(next.status);
          setCountdown(next.countdown);
        });
        if (cancelled) stopListening();
        else unsubscribe = stopListening;
      } catch {
        /* 边框仅作提示，读取失败保持录制色 */
      }
    })();
    return () => {
      cancelled = true;
      unsubscribe?.();
    };
  }, [bridge]);

  const preparing = countdown !== null;

  return (
    <div
      aria-hidden
      className={cx(
        "pointer-events-none fixed inset-0 border-[3px]",
        preparing
          ? "border-sky-500"
          : status === "paused"
            ? "border-amber-500"
            : status === "saving"
              ? "border-blue-500"
              : "border-red-500",
      )}
    />
  );
}
