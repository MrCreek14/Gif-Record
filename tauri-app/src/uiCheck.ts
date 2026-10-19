import { invoke, convertFileSrc } from "@tauri-apps/api/core";
import type { AppSnapshot, SelectionContext, CaptureSources, RecordingPreview, Region } from "./types";

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

async function checkPreferences() {
  const state = () => invoke<AppSnapshot>("get_app_state");
  const windows = () => invoke<{ mainVisible: boolean; mainMinimized: boolean }>("ui_check_windows");
  const until = async (check: () => Promise<boolean>, message: string) => {
    const deadline = Date.now() + 6000;
    while (!(await check())) { if (Date.now() > deadline) throw new Error(message); await wait(100); }
    await wait(100);
  };
  const click = (label: string) => {
    const button = document.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`) ?? Array.from(document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')).find(button => button.textContent === label);
    if (!button) throw new Error(`缺少按钮 ${label}`); button.click();
  };
  const checkbox = (label: string) => {
    const input = Array.from(document.querySelectorAll('label')).find(item => item.textContent?.includes(label))?.querySelector<HTMLInputElement>('input');
    if (!input) throw new Error(`缺少设置 ${label}`); input.click();
  };
  await invoke("ui_check_progress", { stage: "app-preferences" });
  if ((await state()).appPreferences.closeAction !== "ask") throw new Error("关闭默认行为错误");
  click("设置"); await wait(200);
  const dialog = document.querySelector('[role="dialog"][aria-label="设置"]');
  if (!dialog || dialog.getBoundingClientRect().bottom > window.innerHeight) throw new Error("设置弹窗布局错误");
  checkbox("最小化到托盘"); await until(async () => (await state()).appPreferences.minimizeToTray, "托盘设置未保存");
  checkbox("开机自启"); await until(async () => (await state()).appPreferences.launchAtLogin, "自启设置未保存");
  checkbox("开机自启"); await until(async () => !(await state()).appPreferences.launchAtLogin, "自启设置未关闭");
  click("关闭设置"); await wait(100); click("最小化");
  await until(async () => !(await windows()).mainVisible, "最小化未隐藏到托盘");
  await invoke("ui_check_main", { action: "restore" });
  await until(async () => (await windows()).mainVisible && !(await windows()).mainMinimized, "托盘恢复失败");
  click("关闭"); await until(async () => (await state()).closeRequested, "关闭未询问");
  click("取消"); await until(async () => !(await state()).closeRequested, "取消关闭失败");
  await invoke("ui_check_main", { action: "close" });
  await until(async () => (await state()).closeRequested, "系统关闭未询问");
  checkbox("记住我的选择"); await wait(100); click("最小化到托盘");
  await until(async () => !(await windows()).mainVisible && (await state()).appPreferences.closeAction === "tray", "记住托盘选择失败");
  await invoke("ui_check_main", { action: "restore" }); await wait(200); click("关闭");
  await until(async () => !(await windows()).mainVisible, "关闭行为未记住");
  if ((await state()).closeRequested) throw new Error("记住选择后仍然询问");
  await invoke("ui_check_main", { action: "restore" }); await wait(200);
  click("设置"); await wait(200); checkbox("最小化到托盘");
  await until(async () => !(await state()).appPreferences.minimizeToTray, "最小化设置未恢复");
  await invoke("set_app_preferences", { preferences: { minimizeToTray: false, launchAtLogin: false, closeAction: "ask" } });
  click("关闭设置"); await wait(100); click("最小化");
  await until(async () => (await windows()).mainMinimized, "普通最小化失败");
  await invoke("ui_check_main", { action: "restore" });
  await until(async () => (await windows()).mainVisible && !(await windows()).mainMinimized, "还原最小化窗口失败");
  return { dialog: true, persisted: true, startupToggle: true, minimizeToTray: true, restore: true, closeAsk: true, closeCancel: true, systemClose: true, rememberTray: true, normalMinimize: true };
}

interface FloatingControlsProof {
  busy: boolean; controlsVisible: boolean; frameVisible: boolean;
  controlsGeometry: { outside: boolean; excluded: boolean; position: { x: number; y: number }; outerSize: { width: number; height: number } };
}

async function checkBottomControls(outputDir: string, monitor: Region) {
  const state = () => invoke<AppSnapshot>("get_app_state");
  const windows = () => invoke<{ controlsVisible: boolean; controlsGeometry: { outside: boolean }; busy: boolean }>("ui_check_windows");
  const bottom = monitor.y + monitor.height;
  const regions = [
    { x: monitor.x + 100, y: bottom - 190, width: 400, height: 150 },
    { x: monitor.x + Math.round(monitor.width * 0.13), y: monitor.y + 139, width: Math.floor(monitor.width * 0.79), height: monitor.height - 209 },
  ];
  const geometry = [];
  for (const region of regions) {
    await invoke("ui_check_progress", { stage: "bottom-controls" });
    await invoke("set_region", { region });
    await invoke("prepare_recording", { fps: 10, outputDir });
    await wait(400);
    const countdown = await windows();
    if (!countdown.controlsVisible || !countdown.controlsGeometry.outside) throw new Error(`底部选区倒计时停靠失败 ${JSON.stringify({ region, countdown })}`);
    const deadline = Date.now() + 8000;
    while ((await state()).status !== "recording" && Date.now() < deadline) await wait(100);
    if ((await state()).status !== "recording") throw new Error("底部选区录制未开始");
    await wait(400);
    const recording = await windows();
    if (!recording.controlsVisible || !recording.controlsGeometry.outside) throw new Error(`底部选区录制控制条隐藏 ${JSON.stringify({ region, recording })}`);
    await invoke("pause_recording"); await wait(300);
    if (!(await windows()).controlsVisible || (await state()).status !== "paused") throw new Error("底部选区暂停控制条隐藏");
    const moved = { ...region, y: bottom - region.height };
    await invoke("move_recording_region", { region: moved }); await wait(300);
    const paused = await windows();
    if (!paused.controlsVisible || !paused.controlsGeometry.outside) throw new Error(`贴底移动后控制条隐藏 ${JSON.stringify({ moved, paused })}`);
    await invoke("resume_recording"); await wait(300);
    if (!(await windows()).controlsVisible) throw new Error("底部选区继续录制后控制条隐藏");
    await invoke("stop_recording");
    const saveDeadline = Date.now() + 15000;
    while (((await state()).status !== "done" || (await windows()).busy) && Date.now() < saveDeadline) await wait(100);
    if ((await windows()).busy || (await state()).status !== "done") throw new Error("底部选区保存失败");
    geometry.push({ region, recording, moved, paused });
  }
  return geometry;
}

export async function runUiCheck() {
  try {
    await invoke("ui_check_progress", { stage: "frontend-ready" });
    await wait(1500);
    const preferences = await checkPreferences();
    const state = () => invoke<AppSnapshot>("get_app_state");
    const windows = () => invoke<{ mainVisible: boolean; frameVisible: boolean; controlsVisible: boolean; selectorVisible: boolean; invalidOutput: string; busy: boolean }>("ui_check_windows");
    const initial = await state();
    await invoke("ui_check_progress", { stage: "selecting" });
    await invoke("select_region");
    const selection = await invoke<SelectionContext>("get_selection_context");
    if (selection.bounds.width < 200 || selection.scaleFactor <= 0) throw new Error("无效屏幕信息");
    if (selection.monitors.length === 0) throw new Error("缺少显示器信息");
    await invoke("cancel_selection");
    // 第二次打开选择器：覆盖历史 “a webview with label selector already exists” 缺陷
    await invoke("select_region");
    await wait(400);
    await invoke("cancel_selection");
    await invoke("set_region", { region: { x: 100, y: 100, width: 200, height: 150 } });
    const afterRegion = await state();
    if (afterRegion.status !== "idle") throw new Error("确认选区直接启动了录制");
    if (afterRegion.lastRegion?.x !== 100 || afterRegion.lastRegion?.width !== 200) throw new Error("上次区域未记录");
    await invoke("ui_check_progress", { stage: "selection-auto-start" });
    await invoke("select_region", { autoStart: true, fps: 20 });
    await wait(800);
    const choosing = await state();
    if (!choosing.pendingStart || choosing.countdown !== null) throw new Error("选区确认前自动启动标记被消耗");
    const confirmations = await Promise.allSettled(Array.from({ length: 16 }, () =>
      invoke("set_region", { region: { x: 100, y: 100, width: 200, height: 150 } }),
    ));
    if (confirmations.filter((result) => result.status === "fulfilled").length !== 1) throw new Error("重复确认未被阻止");
    const selectionDeadline = Date.now() + 5000;
    while ((await state()).countdown === null && Date.now() < selectionDeadline) await wait(100);
    if ((await state()).countdown === null) throw new Error("确认选区后倒计时未启动");
    if ((await state()).fps !== 20) throw new Error("自动启动丢失所选帧率");
    const selectedWindows = await windows();
    if (selectedWindows.mainVisible || selectedWindows.selectorVisible || !selectedWindows.controlsVisible || !selectedWindows.frameVisible) throw new Error("选区确认后浮层未显示");
    await invoke("cancel_countdown");
    while ((await windows()).busy && Date.now() < selectionDeadline) await wait(100);
    for (const delay of [0, 500, 0, 500]) {
      await invoke("select_region", { autoStart: true });
      await wait(delay);
      await invoke("set_region", { region: { x: 100, y: 100, width: 200, height: 150 } });
      if ((await state()).countdown === null) throw new Error("重复选区未启动倒计时");
      await invoke("cancel_countdown");
      const settledDeadline = Date.now() + 4000;
      while ((await windows()).busy && Date.now() < settledDeadline) await wait(100);
      if ((await windows()).busy || !(await windows()).mainVisible) throw new Error("重复取消后未恢复");
    }
    await invoke("select_region", { autoStart: true });
    await invoke("cancel_selection");
    if ((await state()).pendingStart || (await state()).countdown !== null) throw new Error("取消选区残留自动启动");
    // 复用倒计时窗口
    await invoke("ui_check_progress", { stage: "countdown-create" });
    await invoke("prepare_recording", { fps: 15, outputDir: initial.outputDir });
    const created = await state();
    if (created.countdown === null) throw new Error("首次倒计时未开始");
    if ((await windows()).mainVisible) throw new Error("首次倒计时主窗口未隐藏");
    if (!(await windows()).frameVisible) throw new Error("首次倒计时边框未显示");
    await invoke("cancel_countdown");
    const createDeadline = Date.now() + 5000;
    let createCancelled = await state();
    while (createCancelled.countdown !== null && Date.now() < createDeadline) { await wait(100); createCancelled = await state(); }
    if (createCancelled.countdown !== null) throw new Error("首次倒计时取消失败");
    const createRestore = Date.now() + 5000;
    while (!(await windows()).mainVisible && Date.now() < createRestore) await wait(100);
    if (!(await windows()).mainVisible) throw new Error("首次倒计时取消未恢复主窗口");
    await wait(500);
    await invoke("ui_check_progress", { stage: "recording" });
    const firstActiveAt = Date.now();
    await invoke("start_recording", { fps: 15, outputDir: initial.outputDir });
    await wait(800);
    const recordingWindows = await windows();
    if (recordingWindows.mainVisible || !recordingWindows.frameVisible) throw new Error("录制窗口状态错误");
    await invoke("pause_recording");
    const firstActiveWall = Date.now() - firstActiveAt;
    const pauseAt = Date.now();
    const paused = await state();
    await wait(500);
    const frozen = await state();
    if (paused.status !== "paused" || frozen.frames !== paused.frames || frozen.elapsedMs !== paused.elapsedMs) throw new Error("暂停状态错误");
    if (!document.body.textContent?.includes("已暂停")) throw new Error("界面未接收状态事件");
    await invoke("ui_check_progress", { stage: "pause-move" });
    await invoke("move_recording_region", { region: { x: 130, y: 130, width: 200, height: 150 } });
    await wait(300);
    const moved = await state();
    if (moved.status !== "paused" || moved.region?.x !== 130 || moved.region?.width !== 200) throw new Error("暂停移动选区失败");
    if ((await windows()).frameVisible !== true) throw new Error("移动后边框未恢复");
    const pausedWall = Date.now() - pauseAt;
    const resumedAt = Date.now();
    await invoke("resume_recording");
    await wait(800);
    await invoke("stop_recording");
    const activeWall = firstActiveWall + Date.now() - resumedAt;
    let final = await state();
    const deadline = Date.now() + 15000;
    while ((final.status === "saving" || final.history.length === 0) && Date.now() < deadline) { await wait(100); final = await state(); }
    await invoke("ui_check_progress", { stage: "history" });
    const entry = final.history[0];
    if (final.status !== "done" || !entry) throw new Error(final.error ?? "历史记录缺失");
    if (final.elapsedMs > activeWall + 80 || final.frames < 15) throw new Error(`暂停时长或帧数错误 elapsed=${final.elapsedMs} frames=${final.frames} dropped=${final.droppedFrames} activeWall=${activeWall} pausedWall=${pausedWall}`);
    const thumbnail = await invoke<string | null>("get_history_thumbnail", { id: entry.id });
    if (!thumbnail) throw new Error("缩略图缺失");
    await invoke("ui_check_artifact", { path: entry.path });
    await invoke("rename_recording", { id: entry.id, name: "重命名验证" });
    const renamed = (await state()).history.find((item) => item.id === entry.id);
    if (!renamed || !renamed.name.startsWith("重命名验证") || !renamed.path.includes("重命名验证")) throw new Error("重命名失败");
    await invoke("delete_recording", { id: entry.id });
    if ((await state()).history.some((item) => item.id === entry.id)) throw new Error("删除后记录仍存在");
    const clearedDeadline = Date.now() + 5000;
    while ((await windows()).frameVisible && Date.now() < clearedDeadline) await wait(100);
    if ((await windows()).frameVisible) throw new Error("录制边框未关闭");
    const settled = await state();
    if (settled.region !== null) throw new Error("录制完成后未清除选区");
    if (settled.lastRegion?.x !== 130) throw new Error("移动后的区域未保留为上次区域");
    await invoke("ui_check_progress", { stage: "quick-failure" });
    await invoke("set_region", { region: { x: 100, y: 100, width: 200, height: 150 } });
    const beforeFailure = await windows();
    await invoke("start_recording", { fps: 15, outputDir: beforeFailure.invalidOutput });
    const failureDeadline = Date.now() + 5000;
    while ((await state()).status !== "error" && Date.now() < failureDeadline) await wait(50);
    await wait(500);
    if ((await state()).status !== "error" || !(await windows()).mainVisible) throw new Error("快速失败后未恢复窗口");
    await invoke("ui_check_progress", { stage: "countdown" });
    await invoke("set_region", { region: { x: 100, y: 100, width: 200, height: 150 } });
    await invoke("prepare_recording", { fps: 15, outputDir: initial.outputDir });
    const preparing = await state();
    if (preparing.countdown === null) throw new Error("倒计时未开始");
    if ((await windows()).mainVisible) throw new Error("倒计时期间主窗口未隐藏");
    await invoke("cancel_countdown");
    const cancelDeadline = Date.now() + 4000;
    let cancelled = await state();
    while (cancelled.countdown !== null && Date.now() < cancelDeadline) { await wait(100); cancelled = await state(); }
    if (cancelled.countdown !== null) throw new Error("取消倒计时失败");
    const restoreDeadline = Date.now() + 4000;
    while (!(await windows()).mainVisible && Date.now() < restoreDeadline) await wait(100);
    if (!(await windows()).mainVisible) throw new Error("取消倒计时未恢复主窗口");
    await wait(600);
    await invoke("prepare_recording", { fps: 15, outputDir: initial.outputDir });
    const startDeadline = Date.now() + 8000;
    let started = await state();
    while (started.status !== "recording" && Date.now() < startDeadline) { await wait(100); started = await state(); }
    if (started.status !== "recording" || started.countdown !== null) throw new Error("倒计时后未开始录制");
    await wait(500);
    await invoke("stop_recording");
    const countdownDoneDeadline = Date.now() + 10000;
    let countdownFinal = await state();
    while (countdownFinal.status !== "done" && Date.now() < countdownDoneDeadline) { await wait(100); countdownFinal = await state(); }
    if (countdownFinal.status !== "done" || countdownFinal.frames < 1) throw new Error("倒计时录制保存失败");
    const reuseDeadline = Date.now() + 5000;
    while ((await windows()).busy || (await state()).region !== null) {
      if (Date.now() > reuseDeadline) throw new Error("复用前录制未结束");
      await wait(100);
    }
    await invoke("ui_check_progress", { stage: "reuse-auto-start" });
    let rejected = false;
    try {
      await invoke("prepare_recording", { fps: 20, outputDir: initial.outputDir });
    } catch {
      rejected = true;
    }
    if (!rejected || !(await state()).shortcutWarning?.includes("请先选择区域")) throw new Error("倒计时准备失败未发布错误");
    if ((await windows()).busy || !(await windows()).mainVisible) throw new Error("准备失败未恢复主窗口");
    await invoke("use_last_region", { fps: 20 });
    const reused = await state();
    if (reused.countdown === null || reused.pendingStart || reused.fps !== 20) throw new Error("上次区域未直接倒计时");
    const reuseStartDeadline = Date.now() + 8000;
    while ((await state()).status !== "recording" && Date.now() < reuseStartDeadline) await wait(100);
    if ((await state()).status !== "recording") throw new Error("复用区域未开始录制");
    await wait(300);
    await invoke("stop_recording");
    const reuseSaveDeadline = Date.now() + 10000;
    while ((await state()).status !== "done" && Date.now() < reuseSaveDeadline) await wait(100);
    if ((await state()).status !== "done" || (await state()).frames < 1) throw new Error("复用区域未保存");
    const monitor = selection.monitors.find(m => m.x <= 100 && m.x + m.width > 100) ?? selection.monitors[0];
    if (!monitor) throw new Error("缺少底部停靠测试显示器");
    const bottomControls = await checkBottomControls(initial.outputDir, monitor);
    const corporate = await checkCorporate(initial.outputDir);
    await invoke("finish_ui_check", { report: { ok: true, preferences, corporate, bottomControls, activeWallMs: activeWall, pausedWallMs: pausedWall, elapsedMs: final.elapsedMs, frames: final.frames, droppedFrames: final.droppedFrames, thumbnail: true, historyDeleted: true, failureRestored: true, renamed: true, countdownTested: true, selectionAutoStartTested: true, repeatedSelections: 5, reuseAutoStartTested: true, selectorBounds: selection.bounds, scaleFactor: selection.scaleFactor } });
  } catch (error) {
    await invoke("ui_check_target", { action: "restore" }).catch(() => undefined);
    await invoke("finish_ui_check", { report: { ok: false, error: String(error), snapshot: await invoke("get_app_state").catch(() => null) } });
  }
}

async function checkCorporate(outputDir: string) {
  const state = () => invoke<AppSnapshot>("get_app_state");
  const windows = () => invoke<FloatingControlsProof>("ui_check_windows");
  const until = async (check: () => Promise<boolean>, message: string, timeout = 8000) => { const deadline = Date.now() + timeout; while (!(await check())) { if (Date.now() > deadline) throw new Error(message); await wait(80); } };
  const settled = () => until(async () => !(await windows()).busy, "录制未结束");
  const operateFloatingControls = async () => {
    await wait(400);
    const region = (await state()).region;
    const recording = await windows();
    if (!region || !recording.controlsVisible || !recording.controlsGeometry.excluded || recording.controlsGeometry.outside) throw new Error(`录制内浮条不可用 ${JSON.stringify(recording)}`);
    await invoke("ui_check_controls", { action: "pause" });
    await until(async () => (await state()).status === "paused", "浮条暂停按钮失败");
    await wait(200);
    const paused = await state(); await wait(300);
    if ((await state()).elapsedMs !== paused.elapsedMs || !(await windows()).controlsVisible) throw new Error("暂停时浮条隐藏或计时未冻结");
    await invoke("ui_check_controls", { action: "resume" });
    await until(async () => (await state()).status === "recording", "浮条继续按钮失败");
    await wait(400);
    if (!(await windows()).controlsVisible) throw new Error("继续录制后浮条隐藏");
    await invoke("ui_check_controls", { action: "stop" });
    await until(async () => (await state()).status === "saving" || (await state()).status === "done", "浮条停止按钮失败");
    return { region, controls: recording.controlsGeometry };
  };
  await settled();
  let previousIds = new Set((await state()).history.map(entry => entry.id));
  const markSession = async () => { previousIds = new Set((await state()).history.map(entry => entry.id)); };
  const saved = async (name: string) => {
    await until(async () => {
      const current = await state();
      return current.status === "done" && current.history.some(entry => !previousIds.has(entry.id));
    }, "保存未加入历史");
    await settled();
    const entry = (await state()).history.find(entry => !previousIds.has(entry.id));
    if (!entry) throw new Error("缺少验收 GIF");
    await invoke("ui_check_named_artifact", { id: entry.id, name });
    return entry;
  };
  await invoke("ui_check_progress", { stage: "window-source" });
  const target = await invoke<{ handle: number; processId: number }>("ui_check_target", { action: "info" });
  const sources = await invoke<CaptureSources>("get_capture_sources");
  if (!sources.windows.some(item => item.handle === target.handle && item.processId === target.processId)) throw new Error("专用窗口未列入来源");
  await invoke("set_capture_target", { target: { kind: "window", ...target } });
  const options = { fps: 24, recordCursor: false, optimizeColors: true, maxDimension: 0 };
  const assertLocked = async () => {
    const attempts = await Promise.allSettled([
      invoke("set_recording_options", { options: { ...options, fps: 30 } }),
      invoke("set_capture_target", { target: { kind: "region" } }),
      invoke("select_region"), invoke("use_last_region"), invoke("choose_output_dir"),
    ]);
    if (attempts.some(result => result.status === "fulfilled")) throw new Error("活动期间允许修改录制配置");
  };
  await invoke("prepare_recording", { fps: 24, outputDir, options });
  let locked = false; try { await invoke("set_recording_options", { options: { ...options, fps: 30 } }); } catch { locked = true; }
  if (!locked || (await state()).recordingOptions.fps !== 24) throw new Error("倒计时参数未锁定");
  await assertLocked();
  await until(async () => (await state()).status === "recording", "窗口录制未开始");
  await markSession();
  await assertLocked();
  await wait(500); await invoke("ui_check_target", { action: "move" });
  await until(async () => (await state()).region?.x === 350, "窗口移动未跟随");
  await invoke("ui_check_target", { action: "resize" });
  await until(async () => (await state()).region?.width === 240, "窗口缩放未跟随");
  if ((await state()).outputSize?.width !== 200 || (await state()).outputSize?.height !== 150) throw new Error("窗口缩放改变输出画布");
  await wait(500); await invoke("ui_check_target", { action: "minimize" });
  await until(async () => (await state()).status === "paused", "最小化未自动暂停");
  const paused = await state(); await wait(400); if ((await state()).elapsedMs !== paused.elapsedMs) throw new Error("最小化未冻结时间");
  await assertLocked();
  await invoke("ui_check_target", { action: "restore" }); await wait(300);
  if ((await state()).status !== "paused") throw new Error("恢复窗口自动继续录制");
  await invoke("resume_recording"); await wait(400); await invoke("stop_recording");
  const entry = await saved("window.gif");
  await wait(300);
  await until(async () => (await state()).region !== null, "窗口保存后丢失来源", 1500);
  await invoke("ui_check_shortcut");
  if ((await state()).captureTarget.kind !== "window" || (await state()).countdown === null) throw new Error("窗口快捷键未复用来源");
  await invoke("cancel_countdown"); await settled();
  const preview = await invoke<RecordingPreview>("get_recording_preview", { id: entry.id });
  if (preview.width !== 200 || preview.height !== 150) throw new Error("预览尺寸不一致");
  await new Promise<void>((resolve, reject) => { const image = new Image(); const timer = setTimeout(() => reject(new Error("原生 GIF 预览超时")), 5000); image.onload = () => { clearTimeout(timer); if (image.naturalWidth !== 200) reject(new Error("本地动图尺寸错误")); else resolve(); }; image.onerror = () => { clearTimeout(timer); reject(new Error("本地 GIF 访问失败")); }; image.src = convertFileSrc(preview.path); });
  let rejected = false; try { await invoke("get_recording_preview", { id: "unknown-record" }); } catch { rejected = true; } if (!rejected) throw new Error("任意记录获得预览权限");
  await invoke("ui_check_progress", { stage: "fullscreen-source" });
  const display = sources.displays.find(item => item.current) ?? sources.displays[0]; if (!display) throw new Error("缺少显示器");
  await invoke("ui_check_target", { action: "fullscreen" }); await wait(300);
  await invoke("set_capture_target", { target: { kind: "display", id: display.id } });
  await invoke("prepare_recording", { fps: 30, outputDir, options: { fps: 30, recordCursor: false, optimizeColors: false, maxDimension: 960 } });
  if (!(await windows()).controlsVisible) throw new Error("全屏倒计时不可见");
  await invoke("cancel_countdown"); await settled();
  await invoke("prepare_recording", { fps: 30, outputDir });
  await until(async () => (await state()).status === "recording", "全屏未开始录制");
  await markSession();
  if ((await windows()).frameVisible) throw new Error("全屏录制边框未隐藏");
  const fullscreenControls = await operateFloatingControls();
  await saved("fullscreen.gif");
  await wait(300);
  await until(async () => (await state()).region !== null, "全屏保存后丢失来源", 1500);
  await invoke("ui_check_shortcut");
  if ((await state()).captureTarget.kind !== "display" || (await state()).countdown === null) throw new Error("全屏快捷键未复用来源");
  await invoke("cancel_countdown"); await settled();
  await invoke("set_capture_target", { target: { kind: "region" } });
  await invoke("set_region", { region: { x: display.region.x + 8, y: display.region.y + 8, width: display.region.width - 16, height: display.region.height - 16 } });
  await invoke("ui_check_progress", { stage: "large-region-controls" });
  await invoke("prepare_recording", { fps: 15, outputDir, options: { fps: 15, recordCursor: false, optimizeColors: false, maxDimension: 960 } });
  await until(async () => (await state()).status === "recording", "大选区录制未开始");
  await markSession();
  const largeRegionControls = await operateFloatingControls();
  await saved("large-region.gif");
  await invoke("ui_check_target", { action: "restore" }); await wait(200);
  await invoke("set_capture_target", { target: { kind: "region" } });
  await invoke("set_region", { region: { x: 100, y: 100, width: 200, height: 150 } });
  for (const optimizeColors of [false, true]) {
    await invoke("set_recording_options", { options: { fps: 10, recordCursor: false, optimizeColors, maxDimension: 0 } });
    await invoke("start_recording", { fps: 10, outputDir }); await markSession(); await wait(500); await invoke("stop_recording"); await saved(optimizeColors ? "optimized.gif" : "default.gif");
    await invoke("set_region", { region: { x: 100, y: 100, width: 200, height: 150 } });
  }
  await invoke("set_capture_target", { target: { kind: "window", ...target } });
  await invoke("start_recording", { fps: 30, outputDir }); await wait(300); await invoke("ui_check_target", { action: "close" });
  await until(async () => (await state()).status === "done", "关闭目标未自动保存"); await settled();
  return { sourceCatalog: true, windowMovement: true, fixedCanvas: true, minimizePaused: true, restoreManual: true, closedSaved: true, fullscreenCancelable: true, fullscreenControls, largeRegionControls, optionsLocked: true, repeatSources: true, shortcutSources: true, nativePreview: true, previewRestricted: true, fps24: true, fps30: true, optimizeColors: true };
}
