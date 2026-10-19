import { describe, expect, it } from "vitest";
import { deriveControlState, primaryActionLabel } from "./state";
import type { AppSnapshot, AppStatus } from "./types";

function snapshot(status: AppStatus, withRegion = true): AppSnapshot {
  return {
    appPreferences: { minimizeToTray: false, launchAtLogin: false, closeAction: "ask" }, closeRequested: false,
    captureTarget: { kind: "region" }, recordingOptions: { fps: 10, recordCursor: true, optimizeColors: false, maxDimension: 0 }, outputSize: null, recordingWarning: null,
    status,
    region: withRegion ? { x: 0, y: 0, width: 800, height: 450 } : null,
    outputDir: "D:\\Recordings",
    fps: 10,
    elapsedMs: 0,
    frames: 0,
    droppedFrames: 0,
    error: null,
    history: [],
    shortcutWarning: null,
    lastRegion: null,
    pendingStart: false,
    countdown: null,
  };
}

describe("deriveControlState", () => {
  it("倒计时与待确认启动锁定再次开始", () => {
    expect(deriveControlState({ ...snapshot("idle"), countdown: 3 }).canStart).toBe(false);
    expect(deriveControlState({ ...snapshot("idle"), pendingStart: true }).locked).toBe(true);
  });
  it("idle 允许开始，不允许暂停/停止", () => {
    const state = deriveControlState(snapshot("idle"));
    expect(state.canStart).toBe(true);
    expect(state.canPause).toBe(false);
    expect(state.canResume).toBe(false);
    expect(state.canStop).toBe(false);
    expect(state.locked).toBe(false);
  });

  it("recording 只允许暂停与停止", () => {
    const state = deriveControlState(snapshot("recording"));
    expect(state.canPause).toBe(true);
    expect(state.canStop).toBe(true);
    expect(state.canStart).toBe(false);
    expect(state.canResume).toBe(false);
  });

  it("paused 允许继续与停止，不允许暂停", () => {
    const state = deriveControlState(snapshot("paused"));
    expect(state.canResume).toBe(true);
    expect(state.canStop).toBe(true);
    expect(state.canPause).toBe(false);
    expect(state.canStart).toBe(false);
  });

  it("saving 锁定全部录制操作", () => {
    const state = deriveControlState(snapshot("saving"));
    expect(state.locked).toBe(true);
    expect(state.canStart).toBe(false);
    expect(state.canPause).toBe(false);
    expect(state.canStop).toBe(false);
  });

  it("done / error 可重新开始", () => {
    expect(deriveControlState(snapshot("done")).canStart).toBe(true);
    expect(deriveControlState(snapshot("error")).canStart).toBe(true);
  });

  it("无选区时 hasRegion 为假", () => {
    expect(deriveControlState(snapshot("idle", false)).hasRegion).toBe(false);
  });
});

describe("primaryActionLabel", () => {
  it("无选区引导先选区域", () => {
    expect(primaryActionLabel(deriveControlState(snapshot("idle", false)))).toBe("选择录制区域");
    expect(primaryActionLabel(deriveControlState(snapshot("idle", true)))).toBe("开始录制");
  });
});

