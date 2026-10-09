import type { AppSnapshot } from "./types";

/**
 * 计算按钮状态
 */
export interface ControlState {
  phase: AppSnapshot["status"];
  /**
 * 锁定保存操作
 */
  locked: boolean;
  canStart: boolean;
  canPause: boolean;
  canResume: boolean;
  canStop: boolean;
  /**
 * 检查选区
 */
  hasRegion: boolean;
}

export function deriveControlState(snapshot: AppSnapshot): ControlState {
  const phase = snapshot.status;
  const active = phase === "recording" || phase === "paused";
  const locked = phase === "saving" || snapshot.countdown !== null || snapshot.pendingStart;
  return {
    phase,
    locked,
    canStart: !active && !locked,
    canPause: phase === "recording",
    canResume: phase === "paused",
    canStop: active,
    hasRegion: snapshot.region !== null,
  };
}

/**
 * 获取按钮文案
 */
export function primaryActionLabel(state: ControlState): string {
  if (state.hasRegion) return "开始录制";
  return "选择录制区域";
}

