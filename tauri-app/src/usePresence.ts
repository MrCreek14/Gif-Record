import { useEffect, useState } from "react";

/** Keep an exiting surface mounted until its short closing animation ends. */
export function usePresence(open: boolean, exitMs = 140): boolean {
  const [mounted, setMounted] = useState(open);
  useEffect(() => {
    if (open) { setMounted(true); return; }
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const timer = window.setTimeout(() => setMounted(false), reduced ? 0 : exitMs);
    return () => window.clearTimeout(timer);
  }, [open, exitMs]);
  return open || mounted;
}
