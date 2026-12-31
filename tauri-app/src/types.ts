/**
 * 物理选区
 */
export interface Region {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface RecordingOptions { fps: number; recordCursor: boolean; optimizeColors: boolean; maxDimension: number }
export type CaptureTarget = { kind: "region" } | { kind: "window"; handle: number; processId: number } | { kind: "display"; id: string };
export interface OutputSize { width: number; height: number }
export interface CaptureWindow { handle: number; processId: number; title: string; region: Region; minimized?: boolean }
export interface CaptureDisplay { id: string; name: string; region: Region; current: boolean }
export interface CaptureSources { windows: CaptureWindow[]; displays: CaptureDisplay[] }
export interface RecordingPreview { path: string; name: string; width: number; height: number; bytes: number; durationMs: number }

/**
 * 最近录制
 */
export interface HistoryEntry {
  id: string;
  path: string;
  name: string;
  /**
 * 录制时间
 */
  createdAt: string;
  bytes: number;
  durationMs: number;
  thumbnail: string | null;
}

export type AppStatus = "idle" | "recording" | "paused" | "saving" | "done" | "error";

/**
 * 应用状态
 */
export interface AppPreferences {
  minimizeToTray: boolean;
  launchAtLogin: boolean;
  closeAction: "ask" | "exit" | "tray";
}

export interface AppSnapshot {
  appPreferences: AppPreferences;
  closeRequested: boolean;
  captureTarget: CaptureTarget;
  recordingOptions: RecordingOptions;
  outputSize: OutputSize | null;
  recordingWarning: string | null;
  status: AppStatus;
  region: Region | null;
  /**
 * 上次使用的区域
 */
  lastRegion: Region | null;
  outputDir: string;
  fps: number;
  elapsedMs: number;
  frames: number;
  droppedFrames: number;
  error: string | null;
  history: HistoryEntry[];
  shortcutWarning: string | null;
  /**
 * 选区确认后等待自动开始
 */
  pendingStart: boolean;
  /**
 * 倒计时剩余秒数
 */
  countdown: number | null;
}

/** 剪辑帧 */
export interface TrimFrame { index: number; delayCs: number; timeMs: number }
export interface TrimSession {
  id: string; name: string; width: number; height: number; frameCount: number;
  frames: TrimFrame[]; firstFrame: string;
  tileWidth: number; tileHeight: number;
}
export interface TrimBatch { indices: number[]; cols: number; dataUrl: string }
export interface TrimTile { url: string; x: number; y: number }
export interface TrimGroup { start: number; end: number; startMs: number; endMs: number }
export interface TrimPreview { dataUrl: string; width: number; height: number; durationMs: number; bytes: number }

/**
 * 选区上下文
 */
export interface SelectionContext {
  bounds: Region;
  region: Region | null;
  scaleFactor: number;
  /**
 * 显示器物理区域
 */
  monitors: Region[];
  /**
 * 暂停移动模式
 */
  moving: boolean;
}
export interface VideoSource {
  path: string;
  name: string;
  width: number;
  height: number;
  durationMs: number;
}

export interface VideoConversionOptions {
  startMs: number;
  endMs: number | null;
  fps: number;
  maxDimension: number;
}

export interface ConversionResult {
  path: string;
  name: string;
}
