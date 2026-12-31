import { Channel, invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import type { AppPreferences, AppSnapshot, HistoryEntry, Region, SelectionContext, RecordingOptions, CaptureTarget, CaptureSources, RecordingPreview, TrimSession, TrimPreview, TrimBatch } from "./types";
import type { VideoSource, VideoConversionOptions, ConversionResult } from "./types";

type ConversionProgress = (percent: number | null) => void;

/**
 * 桌面接口
 */
export interface Bridge {
  readonly isPreview: boolean;
  getAppState(): Promise<AppSnapshot>;
  setAppPreferences(preferences: AppPreferences): Promise<void>;
  minimizeMain(): Promise<void>;
  requestMainClose(): Promise<void>;
  resolveMainClose(action: "exit" | "tray" | null, remember: boolean): Promise<void>;
  getCaptureSources(): Promise<CaptureSources>;
  setCaptureTarget(target: CaptureTarget): Promise<void>;
  setRecordingOptions(options: RecordingOptions): Promise<void>;
  getRecordingPreview(id: string): Promise<RecordingPreview>;
  getTrimSession(id: string): Promise<TrimSession>;
  loadTrimThumbnails(id: string, indices: number[], onBatch: (batch: TrimBatch) => void, onError: (message: string) => void): Promise<() => void>;
  getTrimFrame(id: string, index: number): Promise<string>;
  previewTrim(id: string, keep: number[]): Promise<TrimPreview>;
  saveTrim(id: string, keep: number[], name?: string, overwrite?: boolean): Promise<HistoryEntry>;
  pickConversionVideo(): Promise<VideoSource | null>;
  convertVideoToGif(path: string, options: VideoConversionOptions, progress: ConversionProgress): Promise<ConversionResult>;
  convertGifToVideo(id: string, progress: ConversionProgress): Promise<ConversionResult>;
  cancelConversion(): Promise<void>;
  revealConversion(path: string): Promise<void>;
  copyRecordingPath(id: string): Promise<void>;
  copyRecordingFile(id: string): Promise<void>;
  openOutputDir(): Promise<void>;
  getSelectionContext(): Promise<SelectionContext>;
  /**
 * 选择录制区域
 */
  selectRegion(autoStart?: boolean, fps?: number, options?: RecordingOptions): Promise<void>;
  setRegion(region: Region): Promise<void>;
  cancelSelection(): Promise<void>;
  /**
 * 先在选区旁倒计时再开始录制
 */
  prepareRecording(fps: number, outputDir: string, options?: RecordingOptions): Promise<void>;
  /**
 * 取消倒计时
 */
  cancelCountdown(): Promise<void>;
  pauseRecording(): Promise<void>;
  resumeRecording(): Promise<void>;
  stopRecording(): Promise<void>;
  chooseOutputDir(): Promise<string | null>;
  openRecording(id: string): Promise<void>;
  revealRecording(id: string): Promise<void>;
  deleteRecording(id: string): Promise<void>;
  /**
 * 重命名录制文件
 */
  renameRecording(id: string, name: string): Promise<void>;
  /**
 * 使用上次区域
 */
  useLastRegion(fps?: number, options?: RecordingOptions): Promise<void>;
  /**
 * 暂停时打开移动选区
 */
  openMoveRegion(): Promise<void>;
  /**
 * 应用移动后的区域
 */
  moveRecordingRegion(region: Region): Promise<void>;
  /**
 * 按需读取缩略图
 */
  getHistoryThumbnail(id: string): Promise<string | null>;
  /**
 * 隐藏当前窗口
 */
  dismissSelf(): Promise<void>;
  /**
 * 订阅状态
 */
  onAppState(callback: (snapshot: AppSnapshot) => void): Promise<() => void>;
}

export function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

// 桌面接口

function createTauriBridge(): Bridge {
  return {
    isPreview: false,
    getAppState: () => invoke<AppSnapshot>("get_app_state"),
    setAppPreferences: (preferences) => invoke<void>("set_app_preferences", { preferences }),
    minimizeMain: () => invoke<void>("minimize_main"),
    requestMainClose: () => invoke<void>("request_main_close"),
    resolveMainClose: (action, remember) => invoke<void>("resolve_main_close", { action, remember }),
    getCaptureSources: () => invoke<CaptureSources>("get_capture_sources"),
    setCaptureTarget: (target) => invoke<void>("set_capture_target", { target }),
    setRecordingOptions: (options) => invoke<void>("set_recording_options", { options }),
    getRecordingPreview: (id) => invoke<RecordingPreview>("get_recording_preview", { id }),
    copyRecordingPath: (id) => invoke<void>("copy_recording_path", { id }),
    copyRecordingFile: (id) => invoke<void>("copy_recording_file", { id }),
    openOutputDir: () => invoke<void>("open_output_dir"),
    getSelectionContext: () => invoke<SelectionContext>("get_selection_context"),
    selectRegion: (autoStart = false, fps, options) => invoke<void>("select_region", { autoStart, fps, options }),
    setRegion: (region) => invoke<void>("set_region", { region }),
    cancelSelection: () => invoke<void>("cancel_selection"),
    prepareRecording: (fps, outputDir, options) => invoke<void>("prepare_recording", { fps, outputDir, options }),
    cancelCountdown: () => invoke<void>("cancel_countdown"),
    pauseRecording: () => invoke<void>("pause_recording"),
    resumeRecording: () => invoke<void>("resume_recording"),
    stopRecording: () => invoke<void>("stop_recording"),
    chooseOutputDir: () => invoke<string | null>("choose_output_dir"),
    openRecording: (id) => invoke<void>("open_recording", { id }),
    revealRecording: (id) => invoke<void>("reveal_recording", { id }),
    deleteRecording: (id) => invoke<void>("delete_recording", { id }),
    renameRecording: (id, name) => invoke<void>("rename_recording", { id, name }),
    useLastRegion: (fps, options) => invoke<void>("use_last_region", { fps, options }),
    openMoveRegion: () => invoke<void>("open_move_region"),
    moveRecordingRegion: (region) => invoke<void>("move_recording_region", { region }),
    getHistoryThumbnail: (id) => invoke<string | null>("get_history_thumbnail", { id }),
    getTrimSession: (id) => invoke<TrimSession>("get_trim_session", { id }),
    async loadTrimThumbnails(id, indices, onBatch, onError) {
      const jobId = crypto.randomUUID();
      const channel = new Channel<TrimBatch | { error: string }>();
      channel.onmessage = (event) => { if ("error" in event) onError(event.error); else onBatch(event); };
      await invoke<void>("start_trim_thumbnails", { id, indices, jobId, onBatch: channel });
      return () => {
        channel.onmessage = () => {};
        void invoke<void>("cancel_trim_thumbnails", { jobId }).catch(() => {});
      };
    },
    getTrimFrame: (id, index) => invoke<string>("get_trim_frame", { id, index }),
    previewTrim: (id, keep) => invoke<TrimPreview>("preview_trim", { id, keep }),
    saveTrim: (id, keep, name, overwrite = false) => invoke<HistoryEntry>("save_trim", { id, keep, name: name ?? null, overwrite }),
    pickConversionVideo: () => invoke<VideoSource | null>("pick_conversion_video"),
    convertVideoToGif(path, options, progress) {
      const onProgress = new Channel<number | null>(progress);
      return invoke<ConversionResult>("convert_video_to_gif", { path, options, onProgress });
    },
    convertGifToVideo(id, progress) {
      const onProgress = new Channel<number | null>(progress);
      return invoke<ConversionResult>("convert_gif_to_video", { id, onProgress });
    },
    cancelConversion: () => invoke<void>("cancel_conversion"),
    revealConversion: path => invoke<void>("reveal_conversion", { path }),
    async dismissSelf() {
      await getCurrentWindow().hide();
    },
    async onAppState(callback) {
      const unlisten = await listen<AppSnapshot>("app-state", (event) => callback(event.payload));
      return unlisten;
    },
  };
}

// 界面预览

const PREVIEW_DIR = "D:\\Personal\\talktogod\\gif-recorder\\dist\\Recordings";

/**
 * 预览缩略图
 */
function previewThumbnail(seed: number): string {
  const fills = ["#dbeafe", "#dcfce7", "#fef3c7", "#fee2e2", "#e0e7ff", "#cffafe"];
  const accents = ["#2563eb", "#16a34a", "#d97706", "#dc2626", "#4f46e5", "#0891b2"];
  const fill = fills[seed % fills.length] ?? "#e2e8f0";
  const accent = accents[seed % accents.length] ?? "#334155";
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="160" height="90">` +
    `<rect width="160" height="90" fill="${fill}"/>` +
    `<rect x="14" y="18" width="92" height="10" rx="5" fill="${accent}"/>` +
    `<rect x="14" y="38" width="60" height="8" rx="4" fill="${accent}" opacity="0.5"/>` +
    `<rect x="14" y="56" width="120" height="14" rx="4" fill="${accent}" opacity="0.25"/>` +
    `<text x="150" y="84" font-size="8" text-anchor="end" fill="#64748b">界面预览</text>` +
    `</svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

function previewHistory(): HistoryEntry[] {
  const base = Date.UTC(2026, 9, 8, 9, 30, 0);
  const rows = [
    { name: "产品演示-登录流程.gif", durationMs: 18_400, bytes: 1_240_000 },
    { name: "报表导出-操作指引.gif", durationMs: 9_600, bytes: 780_000 },
    { name: "键盘快捷键-示意.gif", durationMs: 3_200, bytes: 210_000 },
    { name: "设置页-分步演示.gif", durationMs: 12_800, bytes: 940_000 },
    { name: "错误提示-复现步骤.gif", durationMs: 5_400, bytes: 330_000 },
    { name: "新手引导-三步上手.gif", durationMs: 21_000, bytes: 1_560_000 },
  ];
  return rows.map((row, index) => ({
    id: `preview-${index + 1}`,
    path: `${PREVIEW_DIR}\\${row.name}`,
    name: row.name,
    createdAt: new Date(base - index * 3_600_000).toISOString(),
    bytes: row.bytes,
    durationMs: row.durationMs,
    thumbnail: previewThumbnail(index),
  }));
}

function createMockBridge(preview: string | null): Bridge {
  const demo = new URLSearchParams(window.location.search).get("demo");
  let state: AppSnapshot = {
    appPreferences: { minimizeToTray: false, launchAtLogin: false, closeAction: "ask" }, closeRequested: false,
    captureTarget: demo ? { kind: "region" } : { kind: "window", handle: 100, processId: 100 },
    recordingOptions: { fps: 10, recordCursor: true, optimizeColors: false, maxDimension: 0 },
    outputSize: null,
    recordingWarning: null,
    status: demo === "paused" ? "paused" : demo === "recording" ? "recording" : "idle",
    region: demo ? { x: 120, y: 90, width: 880, height: 495 } : { x: 80, y: 80, width: 1280, height: 720 },
    lastRegion: { x: 120, y: 90, width: 880, height: 495 },
    outputDir: PREVIEW_DIR,
    fps: 10,
    elapsedMs: 0,
    frames: 0,
    droppedFrames: 0,
    error: null,
    history: preview === "empty" ? [] : previewHistory().map((item, index) => preview === "long" && index === 0 ? { ...item, name: "产品演示-非常长的文件名称用于检查省略和菜单边界以及键盘焦点-20261009.gif" } : item),
    shortcutWarning: null,
    pendingStart: false,
    countdown: demo === "countdown" ? 3 : null,
  };

  const subscribers = new Set<(snapshot: AppSnapshot) => void>();
  const channel =
    typeof BroadcastChannel !== "undefined" ? new BroadcastChannel("gif-recorder-preview") : null;
  let timer: ReturnType<typeof setInterval> | null = null;

  const stopTimer = () => {
    if (timer !== null) {
      clearInterval(timer);
      timer = null;
    }
  };

  const publish = () => {
    for (const callback of subscribers) callback(state);
    channel?.postMessage({ type: "state", snapshot: state });
  };

  const startTimer = () => {
    stopTimer();
    timer = setInterval(() => {
      if (state.status !== "recording") return;
      const elapsedMs = state.elapsedMs + 200;
      state = {
        ...state,
        elapsedMs,
        frames: Math.round((elapsedMs / 1000) * state.fps),
        droppedFrames: Math.floor(elapsedMs / 4000),
      };
      publish();
    }, 200);
  };

  // 预览环境模拟倒计时：先显示 3/2/1，再进入录制
  let countdownTimer: ReturnType<typeof setInterval> | null = null;
  const stopCountdown = () => {
    if (countdownTimer !== null) {
      clearInterval(countdownTimer);
      countdownTimer = null;
    }
  };
  const startNow = (fps: number, outputDir: string) => {
    if (state.status === "recording" || state.status === "paused") return;
    state = {
      ...state,
      status: "recording",
      fps,
      outputDir,
      region: state.region ?? { x: 120, y: 90, width: 880, height: 495 },
      elapsedMs: 0,
      frames: 0,
      droppedFrames: 0,
      error: null,
      countdown: null,
    };
    publish();
    startTimer();
  };
  const beginCountdown = (fps: number, outputDir: string) => {
    if (state.status === "recording" || state.status === "paused") return;
    stopCountdown();
    let remaining = 3;
    state = { ...state, fps, outputDir, countdown: remaining, pendingStart: false };
    publish();
    countdownTimer = setInterval(() => {
      remaining -= 1;
      if (remaining <= 0) {
        stopCountdown();
        startNow(fps, outputDir);
        return;
      }
      state = { ...state, countdown: remaining };
      publish();
    }, 1000);
  };

  if (channel) {
    channel.onmessage = (event: MessageEvent) => {
      const data = event.data as { type?: string; snapshot?: AppSnapshot } | null;
      if (data?.type === "state" && data.snapshot) {
        state = data.snapshot;
        for (const callback of subscribers) callback(state);
      }
    };
  }

  return {
    isPreview: true,
    async pickConversionVideo() { throw new Error("请在桌面应用中选择视频"); },
    async convertVideoToGif() { throw new Error("请在桌面应用中转换"); },
    async convertGifToVideo() { throw new Error("请在桌面应用中导出"); },
    async cancelConversion() {},
    async revealConversion() {},
    async getAppState() {
      return state;
    },
    async setAppPreferences(preferences) { state = { ...state, appPreferences: preferences }; publish(); },
    async minimizeMain() {},
    async requestMainClose() { state = { ...state, closeRequested: state.appPreferences.closeAction === "ask" }; publish(); },
    async resolveMainClose(action, remember) {
      state = { ...state, closeRequested: false, appPreferences: remember && action ? { ...state.appPreferences, closeAction: action } : state.appPreferences }; publish();
    },
    async getRecordingPreview(id) {
      if (demo === "preview-error") throw new Error("文件已不存在或无法读取");
      const entry = state.history.find(item => item.id === id);
      if (!entry) throw new Error("录制记录已不存在");
      return { path: "/preview.gif", name: entry.name, width: 640, height: 360, bytes: entry.bytes, durationMs: entry.durationMs };
    },
    async getTrimSession(id) {
      const tileWidth = 64, tileHeight = 36, frameCount = 24;
      return { id, name: "示例剪辑.gif", width: 640, height: 360, frameCount,
        frames: Array.from({ length: frameCount }, (_, i) => ({ index: i, delayCs: 10, timeMs: i * 100 })),
        firstFrame: await this.getTrimFrame("preview", 0), tileWidth, tileHeight } satisfies TrimSession;
    },
    async loadTrimThumbnails(_id, indices, onBatch) {
      const tileWidth = 64, tileHeight = 36, cols = Math.min(8, indices.length), frameCount = indices.length;
      const canvas = document.createElement("canvas");
      canvas.width = tileWidth * cols;
      canvas.height = tileHeight * Math.ceil(frameCount / cols);
      const ctx = canvas.getContext("2d")!;
      for (let i = 0; i < frameCount; i++) {
        ctx.fillStyle = `hsl(${(indices[i]! * 15) % 360} 60% 55%)`;
        ctx.fillRect((i % cols) * tileWidth, Math.floor(i / cols) * tileHeight, tileWidth - 1, tileHeight - 1);
      }
      const timer = window.setTimeout(() => onBatch({ indices, cols, dataUrl: canvas.toDataURL("image/png") }), 100);
      return () => window.clearTimeout(timer);
    },
    async getTrimFrame(_id, index) {
      const tile = document.createElement("canvas");
      tile.width = 640; tile.height = 360;
      const ctx = tile.getContext("2d")!;
      ctx.fillStyle = `hsl(${(index * 15) % 360} 60% 55%)`;
      ctx.fillRect(0, 0, 640, 360);
      ctx.fillStyle = "#0f172a";
      ctx.font = "bold 40px sans-serif";
      ctx.fillText(`第 ${index + 1} 帧`, 40, 190);
      return tile.toDataURL("image/png");
    },
    async previewTrim(_id, keep) {
      return { dataUrl: "/preview.gif", width: 640, height: 360, durationMs: keep.length * 100, bytes: keep.length * 1024 } satisfies TrimPreview;
    },
    async saveTrim(id, keep, _name, overwrite = false) {
      if (overwrite) {
        const original = state.history.find((entry) => entry.id === id);
        if (!original) throw new Error("录制记录已不存在");
        const saved = { ...original, bytes: keep.length * 1024, durationMs: keep.length * 100, createdAt: new Date().toISOString(), thumbnail: null };
        state = { ...state, history: state.history.map((entry) => entry.id === id ? saved : entry) };
        publish();
        return saved;
      }
      return { id: "preview", path: "/preview.gif", name: "示例剪辑-剪辑.gif", createdAt: new Date().toISOString(), bytes: 4096, durationMs: 1200, thumbnail: null } satisfies HistoryEntry;
    },
    async copyRecordingPath(id) { const entry = state.history.find(item => item.id === id); if (!entry) throw new Error("记录已不存在"); await navigator.clipboard.writeText(entry.path); },
    async copyRecordingFile() { throw new Error("浏览器预览无法复制本地文件，请在桌面程序使用"); },
    async openOutputDir() { throw new Error("浏览器预览无法打开本地目录，请在桌面程序使用"); },
    async getCaptureSources() {
      return { windows: [{ handle: 100, processId: 100, title: "示例文档 · 界面预览", region: { x: 80, y: 80, width: 1280, height: 720 } }], displays: [{ id: "preview-display", name: "显示器 1", region: { x: 0, y: 0, width: 1920, height: 1080 }, current: true }] };
    },
    async setCaptureTarget(target) {
      const sources = await this.getCaptureSources();
      const region = target.kind === "window" ? sources.windows.find(item => item.handle === target.handle)?.region : target.kind === "display" ? sources.displays.find(item => item.id === target.id)?.region : null;
      state = { ...state, captureTarget: target, region: region ?? null }; publish();
    },
    async setRecordingOptions(options) { state = { ...state, fps: options.fps, recordingOptions: options }; publish(); },
    async getSelectionContext() {
      // demo=move 时模拟暂停移动模式，便于浏览器预览
      const demoMove = new URLSearchParams(window.location.search).get("demo") === "move";
      const demoRegion = { x: 320, y: 220, width: 800, height: 450 };
      return {
        bounds: { x: 0, y: 0, width: 1440, height: 900 },
        region: state.region ?? (demoMove ? demoRegion : null),
        scaleFactor: 1,
        monitors: [{ x: 0, y: 0, width: 1440, height: 900 }],
        moving: demoMove,
      };
    },
    async selectRegion() {
      /* 预览环境无法创建原生覆盖窗口，忽略。 */
    },
    async setRegion(region) {
      state = { ...state, region, lastRegion: region };
      publish();
    },
    async cancelSelection() {
      /* 预览环境无覆盖窗口。 */
    },
    async prepareRecording(fps, outputDir, options) {
      if (options) state = { ...state, recordingOptions: options };
      beginCountdown(fps, outputDir);
    },
    async cancelCountdown() {
      stopCountdown();
      state = { ...state, countdown: null };
      publish();
    },
    async pauseRecording() {
      if (state.status !== "recording") return;
      stopTimer();
      state = { ...state, status: "paused" };
      publish();
    },
    async resumeRecording() {
      if (state.status !== "paused") return;
      state = { ...state, status: "recording" };
      publish();
      startTimer();
    },
    async stopRecording() {
      if (state.status !== "recording" && state.status !== "paused") return;
      stopTimer();
      const durationMs = state.elapsedMs;
      const frames = state.frames;
      state = { ...state, status: "saving" };
      publish();
      setTimeout(() => {
        const entry: HistoryEntry = {
          id: `preview-${Date.now()}`,
          path: `${state.outputDir}\\预览录制.gif`,
          name: "预览录制.gif",
          createdAt: new Date().toISOString(),
          bytes: Math.max(48_000, frames * 9_000),
          durationMs,
          thumbnail: previewThumbnail(state.history.length % 6),
        };
        state = {
          ...state,
          status: "done",
          region: null,
          pendingStart: false,
          history: [entry, ...state.history].slice(0, 24),
          frames,
        };
        publish();
      }, 600);
    },
    async chooseOutputDir() {
      return state.outputDir;
    },
    async openRecording() {
      /* 预览环境无系统打开能力。 */
    },
    async revealRecording() {
      /* 预览环境无资源管理器。 */
    },
    async deleteRecording(id) {
      state = { ...state, history: state.history.filter((item) => item.id !== id) };
      publish();
    },
    async useLastRegion(fps, options) {
      if (options) state = { ...state, recordingOptions: options };
      if (!state.lastRegion) throw new Error("没有可用的上次区域");
      state = { ...state, captureTarget: { kind: "region" }, region: state.lastRegion };
      beginCountdown(fps ?? state.fps, state.outputDir);
    },
    async openMoveRegion() {
      if (state.status !== "paused") throw new Error("仅暂停时可以移动录制区域");
    },
    async moveRecordingRegion(region) {
      if (state.status !== "paused" || !state.region) throw new Error("仅暂停时可以移动录制区域");
      state = { ...state, region, lastRegion: region };
      publish();
    },
    async getHistoryThumbnail(id) {
      return state.history.find((item) => item.id === id)?.thumbnail ?? null;
    },
    async renameRecording(id, name) {
      const clean = name.trim();
      if (!clean) throw new Error("名称不能为空");
      const entry = state.history.find((item) => item.id === id);
      if (!entry) throw new Error("录制记录已不存在");
      const file = `${clean.replace(/\.gif$/i, "")}.gif`;
      state = {
        ...state,
        history: state.history.map((item) => (item.id === id ? { ...item, name: file } : item)),
      };
      publish();
    },
    async dismissSelf() {
      /* 预览环境无独立窗口。 */
    },
    async onAppState(callback) {
      subscribers.add(callback);
      return () => {
        subscribers.delete(callback);
      };
    },
  };
}

let cached: Bridge | null = null;

/**
 * 获取运行接口
 */
export function getBridge(): Bridge {
  if (cached) return cached;
  const preview = new URLSearchParams(window.location.search).get("preview");
  cached = isTauriRuntime() ? createTauriBridge() : createMockBridge(preview);
  return cached;
}
