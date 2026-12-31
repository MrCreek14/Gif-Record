pub mod model;
mod capture_targets;
mod clipboard;
mod conversion;
mod media_foundation;
mod platform;
mod history;
mod preferences;
mod selection;
pub mod capture;
pub mod palette;
pub mod recorder;
pub mod benchmark;
mod trim;
mod trim_thumbnails;

use std::{path::{Path,PathBuf}, sync::{Arc,Mutex,atomic::{AtomicBool,Ordering}}, time::{Duration,Instant}};
use tauri::{Emitter,Manager,State,WebviewWindow,WebviewWindowBuilder,WebviewUrl,PhysicalPosition,PhysicalSize};
use model::{AppSnapshot,Region,SelectionContext,CaptureTarget,RecordingOptions,CaptureSources};
use capture_targets::TargetState;
use recorder::Recorder;
use history::HistoryStore;
use preferences::{AppPreferences,CloseAction,PreferencesStore};

struct Settings { preferences:PreferencesStore, close_requested:bool, control_warning:Option<String>, target:CaptureTarget, options:RecordingOptions, options_store:PathBuf, region:Option<Region>, last_region:Option<Region>, region_store:PathBuf, output:PathBuf, output_store:PathBuf, fps:u32, history:HistoryStore, warning:Option<String>, selecting:bool, pending:bool, moving:bool, countdown:Option<u32>, cancelled:bool }
struct DesktopState { engine:Recorder, settings:Mutex<Settings>, lifecycle:Mutex<()>, exiting:AtomicBool, starting:AtomicBool, session_active:AtomicBool, controls_relayout:AtomicBool, check_dir:Option<PathBuf>, trim_jobs:trim_thumbnails::ThumbnailJobs }
type Shared = Arc<DesktopState>;
impl DesktopState {
    fn reserve_start(&self)->Result<(),String>{
        let _lifecycle=self.lifecycle.try_lock().map_err(|_|"录制正在切换，请稍候")?;
        self.reserve_start_locked()
    }
    fn reserve_start_locked(&self)->Result<(),String>{
        if self.engine.is_busy()||self.session_active.load(Ordering::SeqCst){return Err("已有录制正在进行".into());}
        if self.starting.swap(true,Ordering::SeqCst){return Err("录制正在启动".into());}Ok(())
    }
    fn snapshot(&self)->AppSnapshot {
        let mut recording=self.engine.snapshot(); let settings=self.settings.lock().unwrap();
        if recording.status=="done"&&self.session_active.load(Ordering::SeqCst){recording.status="saving".into();}
        let region=if self.engine.is_busy(){recording.region.or(settings.region)}else{settings.region};
        AppSnapshot{app_preferences:settings.preferences.value,close_requested:settings.close_requested,capture_target:settings.target.clone(),recording_options:settings.options,output_size:if self.engine.is_busy(){recording.output_size}else{region.map(|r|capture::output_size(r,settings.options.max_dimension))},recording_warning:if self.engine.is_busy(){recording.warning}else{None},status:recording.status,region,last_region:settings.last_region,output_dir:settings.output.to_string_lossy().into(),fps:settings.fps,elapsed_ms:recording.elapsed_ms,frames:recording.frames,dropped_frames:recording.dropped_frames,error:recording.error,history:settings.history.entries_for(&settings.output),shortcut_warning:settings.warning.clone(),pending_start:settings.pending,countdown:settings.countdown}
    }
    fn workers_busy(&self)->bool{self.starting.load(Ordering::SeqCst)||self.engine.is_busy()}
    fn busy(&self)->bool{self.workers_busy()||self.session_active.load(Ordering::SeqCst)}
    fn commit_saved(&self){let mut settings=self.settings.lock().unwrap();if let Some(result)=self.engine.take_result(){if let Err(error)=settings.history.add(&result.path,result.duration_ms){settings.warning=Some(format!("最近记录保存失败 {error}"));}}}
    /// 同步最近记录
    fn refresh_history(&self){
        let Ok(_lifecycle)=self.lifecycle.try_lock() else{return;};
        if self.busy(){return;}
        let mut settings=self.settings.lock().unwrap();let output=settings.output.clone();
        if let Err(error)=settings.history.refresh(&output){settings.warning=Some(format!("最近记录保存失败 {error}"));}
    }
}
struct StartingGuard(Shared);
impl Drop for StartingGuard{fn drop(&mut self){self.0.starting.store(false,Ordering::SeqCst);}}
fn load_last_region(path:&Path)->Option<Region>{let text=std::fs::read_to_string(path).ok()?;let region:Region=serde_json::from_str(&text).ok()?;platform::valid_region(region).then_some(region)}
fn save_last_region(path:&Path,region:Region){if let Some(parent)=path.parent(){let _=std::fs::create_dir_all(parent);}let temporary=path.with_extension("json.tmp");if std::fs::write(&temporary,serde_json::to_vec(&region).unwrap_or_default()).is_ok(){let _=std::fs::rename(&temporary,path);}}
fn clear_last_region(path:&Path){let _=std::fs::remove_file(path);}
fn load_output_dir(path:&Path)->Option<PathBuf>{let text=std::fs::read_to_string(path).ok()?;let dir:PathBuf=serde_json::from_str(&text).ok()?;(!dir.as_os_str().is_empty()).then_some(dir)}
fn save_output_dir(path:&Path,dir:&Path){if let Some(parent)=path.parent(){let _=std::fs::create_dir_all(parent);}let temporary=path.with_extension("json.tmp");if std::fs::write(&temporary,serde_json::to_vec(dir).unwrap_or_default()).is_ok(){let _=std::fs::rename(&temporary,path);}}
fn save_options(settings:&Settings){if let Some(parent)=settings.options_store.parent(){let _=std::fs::create_dir_all(parent);}if let Ok(bytes)=serde_json::to_vec(&settings.options){let _=std::fs::write(&settings.options_store,bytes);}}
fn apply_options(settings:&mut Settings,options:Option<RecordingOptions>,fps:Option<u32>)->Result<(),String>{let mut next=options.unwrap_or(settings.options);if options.is_none(){if let Some(fps)=fps{next.fps=fps;}}next.validate()?;settings.options=next;settings.fps=next.fps;save_options(settings);Ok(())}
fn resolve_ready_region(state:&Shared)->Result<Region,String>{
    let (target,region)={
        let settings=state.settings.lock().unwrap();
        if settings.selecting{return Err("请先确认选区".into());}
        (settings.target.clone(),settings.region)
    };
    match capture_targets::resolve_target(&target,region)?{
        TargetState::Ready(region)=>Ok(region),
        TargetState::Minimized=>capture_targets::restore_and_resolve(&target),
        TargetState::Closed=>Err("目标窗口已关闭，请重新选择".into()),
    }
}
fn publish(app:&tauri::AppHandle){let s=app.state::<Shared>();let _=app.emit("app-state",s.snapshot());}
fn restore(app:&tauri::AppHandle){if let Some(w)=app.get_webview_window("main"){let _=w.unminimize();let _=w.show();let _=w.set_focus();}}
fn reset_overlay(app:&tauri::AppHandle){let state=app.state::<Shared>();{let mut settings=state.settings.lock().unwrap();settings.selecting=false;settings.moving=false;}if let Some(w)=app.get_webview_window("selector"){let _=w.hide();}}
fn cancel_move_if_selecting(app:&tauri::AppHandle){let state=app.state::<Shared>();let region={let settings=state.settings.lock().unwrap();(settings.selecting&&settings.moving).then_some(settings.region).flatten()};if state.settings.lock().unwrap().selecting{reset_overlay(app);if let Some(region)=region{let _=show_frame(app,region);}}}
fn stop_or_cancel(app:&tauri::AppHandle){let state=app.state::<Shared>();let cancelled={let mut settings=state.settings.lock().unwrap();if settings.countdown.is_some(){settings.cancelled=true;settings.countdown=None;true}else{false}};if !cancelled{let _=state.engine.stop();}publish(app);}
fn show_selector(app:&tauri::AppHandle,auto_start:bool,moving:bool,fps:Option<u32>)->Result<(),String>{
    let state=app.state::<Shared>();if !moving&&state.busy(){return Err("录制中无法调整选区".into());}
    {let mut settings=state.settings.lock().unwrap();if settings.selecting{return Ok(());}settings.selecting=true;settings.pending=auto_start;settings.moving=moving;if auto_start{if let Some(fps)=fps{settings.fps=fps;}}}
    let result=(||{
        let b=platform::bounds();
        let w=match app.get_webview_window("selector"){
            Some(w)=>{w.set_position(PhysicalPosition::new(b.x,b.y)).map_err(|e|e.to_string())?;w.set_size(PhysicalSize::new(b.width,b.height)).map_err(|e|e.to_string())?;let _=w.eval("window.location.reload()");w}
            None=>{let w=WebviewWindowBuilder::new(app,"selector",WebviewUrl::App("index.html?window=selector".into()))
                .title("调整录制区域").transparent(true).decorations(false).always_on_top(true).skip_taskbar(true).resizable(false).visible(false).shadow(false).build().map_err(|e|e.to_string())?;
                w.set_position(PhysicalPosition::new(b.x,b.y)).map_err(|e|e.to_string())?;w.set_size(PhysicalSize::new(b.width,b.height)).map_err(|e|e.to_string())?;w}
        };
        if !moving{if let Some(main)=app.get_webview_window("main"){let _=main.hide();}}
        if moving{if let Some(frame)=app.get_webview_window("frame"){let _=frame.hide();}}
        w.show().map_err(|e|e.to_string())?;w.set_focus().map_err(|e|e.to_string())?;Ok(())
    })();
    if result.is_err(){
        state.settings.lock().unwrap().pending=false;
        reset_overlay(app);
        if moving{let region=state.settings.lock().unwrap().region;if let Some(region)=region{let _=show_frame(app,region);}}else{restore(app);}
    }
    result
}
const CHIP_W:f64=420.0;
const CHIP_H:f64=64.0;
const FRAME_MARGIN:i32=3;
fn hide_recording_windows(app:&tauri::AppHandle){if let Some(w)=app.get_webview_window("controls"){let _=w.hide();}if let Some(w)=app.get_webview_window("frame"){let _=w.hide();}}
fn controls_safe(window:&WebviewWindow,region:Region)->bool{platform::outside(window,region)||platform::excluded(window)}
fn show_controls(app:&tauri::AppHandle,region:Region)->Result<(),String>{
    let w=match app.get_webview_window("controls"){
        Some(w)=>w,
        None=>{let w=WebviewWindowBuilder::new(app,"controls",WebviewUrl::App("index.html?window=controls".into()))
            .title("录制控制").inner_size(CHIP_W,CHIP_H).transparent(true).no_redirection_bitmap(true).decorations(false).shadow(false).always_on_top(true).skip_taskbar(true).resizable(false).visible(false).build().map_err(|e|e.to_string())?;
            w}
    };
    let excluded=platform::exclude(&w);
    let scale=w.scale_factor().unwrap_or(1.0);
    let has_warning=app.state::<Shared>().engine.is_busy()&&app.state::<Shared>().engine.snapshot().warning.is_some();
    let _=w.hide();
    w.set_size(PhysicalSize::new((CHIP_W*scale).ceil() as u32,((if has_warning{96.0}else{CHIP_H})*scale).ceil() as u32)).map_err(|e|e.to_string())?;
    // 停靠与 GetWindowRect 的避让检查使用同一外框尺寸，包括 Windows 隐形边框。
    let outer=w.outer_size().map_err(|e|e.to_string())?;
    let size=(outer.width as i32,outer.height as i32);
    w.set_always_on_top(true).map_err(|e|e.to_string())?;
    if let Some(monitor)=selection::monitor_for_region(region,&platform::monitors()){
        if let Some((x,y))=selection::place(region,size,monitor){
            w.set_position(PhysicalPosition::new(x,y)).map_err(|e|e.to_string())?;
            // Tauri 的窗口操作可能排入 UI 线程；同步读取位置后再查询原生外框。
            w.outer_position().map_err(|e|e.to_string())?;
            if platform::outside(&w,region){w.show().map_err(|e|e.to_string())?;platform::strip_overlay_chrome(&w);if platform::outside(&w,region){return Ok(());}let _=w.hide();}
        }
        let countdown=app.state::<Shared>().settings.lock().unwrap().countdown.is_some();
        if countdown||excluded{
            let (x,y)=if countdown{selection::countdown_place(region,size,monitor)}else{selection::floating_place(size,monitor)};
            w.set_position(PhysicalPosition::new(x,y)).map_err(|e|e.to_string())?;
            w.show().map_err(|e|e.to_string())?;
            platform::strip_overlay_chrome(&w);
        }
    }
    Ok(())
}
fn show_frame(app:&tauri::AppHandle,region:Region)->Result<(),String>{
    let rect=selection::frame_rect(region,FRAME_MARGIN);
    let w=match app.get_webview_window("frame"){
        Some(w)=>w,
        None=>{let w=WebviewWindowBuilder::new(app,"frame",WebviewUrl::App("index.html?window=frame".into()))
            .title("录制范围").transparent(true).decorations(false).always_on_top(true).skip_taskbar(true).resizable(false).visible(false).shadow(false).focusable(false).build().map_err(|e|e.to_string())?;
            let _=w.set_ignore_cursor_events(true);platform::exclude(&w);w}
    };
    w.set_position(PhysicalPosition::new(rect.x,rect.y)).map_err(|e|e.to_string())?;
    w.set_size(PhysicalSize::new(rect.width,rect.height)).map_err(|e|e.to_string())?;
    w.show().map_err(|e|e.to_string())?;
    platform::strip_overlay_chrome(&w);
    Ok(())
}
fn begin(app:&tauri::AppHandle,fps:u32,output:String)->Result<(),String>{
    let state=app.state::<Shared>().inner().clone();
    state.reserve_start()?;
    let _guard=StartingGuard(state);
    begin_reserved(app,fps,output,false)
}
fn begin_reserved(app:&tauri::AppHandle,fps:u32,output:String,windows_ready:bool)->Result<(),String>{
    let state=app.state::<Shared>();let _lifecycle=state.lifecycle.try_lock().map_err(|_|"录制正在切换，请稍候")?;if state.engine.is_busy(){return Err("已有录制正在进行".into());}
    if state.exiting.load(Ordering::SeqCst){return Err("应用正在退出".into());}
    let resolved=resolve_ready_region(state.inner())?;
    let (region,target,options)={let mut settings=state.settings.lock().unwrap();if settings.selecting{return Err("请先确认选区".into());}let r=resolved;settings.region=Some(r);settings.options.fps=fps;settings.fps=fps;settings.output=PathBuf::from(&output);settings.pending=false;(r,settings.target.clone(),settings.options)};
    state.commit_saved();
    if let Err(error)=show_controls(app,region){hide_recording_windows(app);restore(app);return Err(format!("控制窗口初始化失败 {error}"));}
    if !windows_ready {
        if let Err(error)=show_frame(app,region){if let Some(w)=app.get_webview_window("frame"){let _=w.hide();}state.settings.lock().unwrap().warning=Some(format!("录制范围提示初始化失败 {error}"));}
    }
    if state.exiting.load(Ordering::SeqCst){hide_recording_windows(app);restore(app);return Err("应用正在退出".into());}
    if let Some(w)=app.get_webview_window("main"){let _=w.hide();}
    if let Some(w)=app.get_webview_window("controls"){if !controls_safe(&w,region){let _=w.hide();}}
    if matches!(target,CaptureTarget::Display{..}){if let Some(w)=app.get_webview_window("frame"){let _=w.hide();}}
    unsafe{windows_sys::Win32::Graphics::Dwm::DwmFlush();}
    if let Err(error)=state.engine.start_with_options(region,target,options,&PathBuf::from(output)){hide_recording_windows(app);restore(app);return Err(error);}state.session_active.store(true,Ordering::SeqCst);publish(app);Ok(())
}
const COUNTDOWN_SECS:u32=3;
/// 先隐藏主窗口并在选区底部倒计时，结束后开始采集
fn start_countdown(app:&tauri::AppHandle,fps:u32,output:String,options:Option<RecordingOptions>)->Result<(),String>{
    let state=app.state::<Shared>().inner().clone();
    state.reserve_start()?;
    start_countdown_reserved(app,fps,output,options)
}
fn start_countdown_reserved(app:&tauri::AppHandle,fps:u32,output:String,options:Option<RecordingOptions>)->Result<(),String>{
    let state=app.state::<Shared>().inner().clone();
    let prepared=(||{
        if state.exiting.load(Ordering::SeqCst){return Err("应用正在退出".into());}
        if state.engine.is_busy(){return Err("已有录制正在进行".into());}
        let resolved=resolve_ready_region(&state)?;
        let region={let mut settings=state.settings.lock().unwrap();if settings.selecting{return Err("请先确认选区".into());}let r=resolved;apply_options(&mut settings,options,Some(fps))?;settings.region=Some(r);settings.output=PathBuf::from(&output);settings.pending=false;settings.countdown=Some(COUNTDOWN_SECS);settings.cancelled=false;r};
        state.commit_saved();
        if let Err(error)=show_controls(app,region){return Err(format!("控制窗口初始化失败 {error}"));}
        if let Err(error)=show_frame(app,region){if let Some(w)=app.get_webview_window("frame"){let _=w.hide();}state.settings.lock().unwrap().warning=Some(format!("录制范围提示初始化失败 {error}"));}
        if let Some(w)=app.get_webview_window("main"){let _=w.hide();}
        publish(app);Ok(region)
    })();
    match prepared {
        Ok(_)=>{let ui=app.clone();let worker=state.clone();std::thread::spawn(move||countdown_loop(ui,worker,output));Ok(())}
        Err(error)=>{state.starting.store(false,Ordering::SeqCst);{let mut settings=state.settings.lock().unwrap();settings.countdown=None;settings.cancelled=false;settings.warning=Some(error.clone());}hide_recording_windows(app);restore(app);publish(app);Err(error)}
    }
}
fn countdown_loop(app:tauri::AppHandle,state:Shared,output:String){
    let _guard=StartingGuard(state.clone());
    let fps=state.settings.lock().unwrap().fps;
    let mut remaining=COUNTDOWN_SECS;
    while remaining>0 {
        std::thread::sleep(Duration::from_millis(1000));
        let stopped={let settings=state.settings.lock().unwrap();settings.cancelled||state.exiting.load(Ordering::SeqCst)};
        if stopped{break;}
        remaining=remaining.saturating_sub(1);
        state.settings.lock().unwrap().countdown=Some(remaining);
        publish(&app);
    }
    let cancelled={let mut settings=state.settings.lock().unwrap();let cancelled=settings.cancelled||remaining>0||state.exiting.load(Ordering::SeqCst);settings.cancelled=false;settings.countdown=None;cancelled};
    if cancelled {
        hide_recording_windows(&app);restore(&app);publish(&app);return;
    }
    if let Err(error)=begin_reserved(&app,fps,output,true){hide_recording_windows(&app);restore(&app);state.settings.lock().unwrap().warning=Some(error);publish(&app);}
}
fn pause_toggle(app:&tauri::AppHandle){let s=app.state::<Shared>();if s.engine.snapshot().status=="paused"{cancel_move_if_selecting(app);let _=s.engine.resume();}else{let _=s.engine.pause();}publish(app);}
fn request_exit(app:&tauri::AppHandle){
    let state=app.state::<Shared>().inner().clone();if state.exiting.swap(true,Ordering::SeqCst){return;}
    app.state::<conversion::ConversionJobs>().cancel();
    let handle=app.clone();
    std::thread::spawn(move||{while state.starting.load(Ordering::SeqCst){std::thread::sleep(Duration::from_millis(20));}let _=state.engine.stop();while state.workers_busy(){std::thread::sleep(Duration::from_millis(20));}state.commit_saved();while handle.state::<conversion::ConversionJobs>().active(){std::thread::sleep(Duration::from_millis(20));}handle.exit(0);});
}

#[tauri::command] fn set_app_preferences(preferences:AppPreferences,app:tauri::AppHandle)->Result<(),String>{
    app.state::<Shared>().settings.lock().unwrap().preferences.update(preferences)?;publish(&app);Ok(())
}
#[tauri::command] fn minimize_main(app:tauri::AppHandle)->Result<(),String>{
    let tray=app.state::<Shared>().settings.lock().unwrap().preferences.value.minimize_to_tray;
    if let Some(window)=app.get_webview_window("main"){if tray{window.hide()}else{window.minimize()}.map_err(|e|e.to_string())?;}Ok(())
}
#[tauri::command] fn request_main_close(app:tauri::AppHandle){
    let action={let state=app.state::<Shared>();let mut settings=state.settings.lock().unwrap();let action=settings.preferences.value.close_action;if action==CloseAction::Ask{settings.close_requested=true;}action};
    match action{CloseAction::Ask=>{restore(&app);publish(&app);},CloseAction::Tray=>{if let Some(window)=app.get_webview_window("main"){let _=window.hide();}},CloseAction::Exit=>request_exit(&app)}
}
#[tauri::command] fn resolve_main_close(action:Option<CloseAction>,remember:bool,app:tauri::AppHandle)->Result<(),String>{
    if action==Some(CloseAction::Ask){return Err("请选择退出或最小化到托盘".into());}
    {let state=app.state::<Shared>();let mut settings=state.settings.lock().unwrap();
        if remember{if let Some(action)=action{let value=AppPreferences{close_action:action,..settings.preferences.value};settings.preferences.update(value)?;}}
        settings.close_requested=false;
    }
    publish(&app);
    match action{Some(CloseAction::Exit)=>request_exit(&app),Some(CloseAction::Tray)=>{if let Some(window)=app.get_webview_window("main"){window.hide().map_err(|e|e.to_string())?;}},_=>{}}
    Ok(())
}
#[tauri::command] fn get_app_state(state:State<Shared>)->AppSnapshot{state.settings.lock().unwrap().history.prune();state.snapshot()}
#[tauri::command] fn get_capture_sources(app:tauri::AppHandle)->Result<CaptureSources,String>{capture_targets::list_sources(&app)}
#[tauri::command] fn set_capture_target(target:CaptureTarget,app:tauri::AppHandle)->Result<(),String>{
    let state=app.state::<Shared>();let _guard=state.lifecycle.try_lock().map_err(|_|"录制正在切换")?;
    if state.busy(){return Err("录制中无法调整来源".into());}
    {let mut settings=state.settings.lock().unwrap();if settings.selecting{return Err("请先完成选区".into());}
    let region=if target==CaptureTarget::Region{None}else{match capture_targets::resolve_target(&target,None)?{TargetState::Ready(region)=>Some(region),TargetState::Minimized=>Some(capture_targets::restored_region(&target).ok_or("窗口范围不可用".to_string())?),TargetState::Closed=>return Err("目标窗口不可用".into())}};
    settings.target=target;settings.region=region;}publish(&app);Ok(())
}
#[tauri::command] fn set_recording_options(options:RecordingOptions,app:tauri::AppHandle)->Result<(),String>{
    let state=app.state::<Shared>();let _guard=state.lifecycle.try_lock().map_err(|_|"录制正在切换")?;
    if state.busy(){return Err("录制中无法调整参数".into());}
    {let mut settings=state.settings.lock().unwrap();if settings.selecting{return Err("请先完成选区".into());}apply_options(&mut settings,Some(options),None)?;}publish(&app);Ok(())
}
#[tauri::command] async fn select_region(auto_start:Option<bool>,fps:Option<u32>,options:Option<RecordingOptions>,app:tauri::AppHandle)->Result<(),String>{
    let state=app.state::<Shared>();let _lifecycle=state.lifecycle.try_lock().map_err(|_|"录制正在切换")?;if state.busy(){return Err("录制中无法调整参数".into());}
    {let mut settings=state.settings.lock().unwrap();if settings.selecting{return Err("请先完成选区".into());}apply_options(&mut settings,options,fps)?;if settings.target!=CaptureTarget::Region{settings.target=CaptureTarget::Region;settings.region=None;}}
    show_selector(&app,auto_start.unwrap_or(false),false,None)
}
#[tauri::command] fn get_selection_context(window:WebviewWindow,state:State<Shared>)->SelectionContext{let settings=state.settings.lock().unwrap();SelectionContext{bounds:platform::bounds(),region:settings.region,scale_factor:window.scale_factor().unwrap_or(1.0),monitors:platform::monitors(),moving:settings.moving}}
#[tauri::command] async fn set_region(region:Region,app:tauri::AppHandle)->Result<(),String>{
    let state=app.state::<Shared>();
    let _lifecycle=state.lifecycle.try_lock().map_err(|_|"选区正在确认，请稍候")?;
    if state.busy(){return Err("录制中无法调整选区".into());}
    if !selection::contained(region,platform::bounds()){return Err("选区无效或超出屏幕".into());}
    let (auto_start,fps,output)={
        let mut settings=state.settings.lock().unwrap();
        settings.target=CaptureTarget::Region;settings.region=Some(region);settings.last_region=Some(region);
        save_last_region(&settings.region_store,region);
        let auto_start=std::mem::take(&mut settings.pending);
        (auto_start,settings.fps,settings.output.to_string_lossy().into_owned())
    };
    reset_overlay(&app);
    if auto_start{state.reserve_start_locked()?;drop(_lifecycle);start_countdown_reserved(&app,fps,output,None)}else{restore(&app);publish(&app);Ok(())}
}
#[tauri::command] fn cancel_selection(app:tauri::AppHandle){let state=app.state::<Shared>();let moving=state.settings.lock().unwrap().moving;state.settings.lock().unwrap().pending=false;reset_overlay(&app);if moving{if let Some(region)=state.settings.lock().unwrap().region{let _=show_frame(&app,region);}}else{restore(&app);}publish(&app);}
#[tauri::command] async fn use_last_region(fps:Option<u32>,options:Option<RecordingOptions>,app:tauri::AppHandle)->Result<(),String>{
    let state=app.state::<Shared>();let lifecycle=state.lifecycle.try_lock().map_err(|_|"录制正在切换")?;if state.busy(){return Err("录制中无法开始新的录制".into());}
    let region={let settings=state.settings.lock().unwrap();if settings.selecting{return Err("请先完成选区".into());}settings.last_region};
    let Some(region)=region else {return Err("没有可用的上次区域，请先选择录制区域".into());};
    if !platform::valid_region(region){let mut settings=state.settings.lock().unwrap();settings.last_region=None;let store=settings.region_store.clone();drop(settings);clear_last_region(&store);publish(&app);return Err("上次区域已不可用，请重新选择".into());}
    let (fps,output)={let mut settings=state.settings.lock().unwrap();settings.target=CaptureTarget::Region;settings.region=Some(region);settings.pending=false;(fps.unwrap_or(settings.fps),settings.output.to_string_lossy().into_owned())};
    state.reserve_start_locked()?;drop(lifecycle);
    start_countdown_reserved(&app,fps,output,options)
}
#[tauri::command] async fn open_move_region(app:tauri::AppHandle)->Result<(),String>{if app.state::<Shared>().settings.lock().unwrap().target!=CaptureTarget::Region{return Err("此来源不能移动选区".into());}if app.state::<Shared>().engine.snapshot().status!="paused"{return Err("仅暂停时可以移动录制区域".into());}show_selector(&app,false,true,None)}
#[tauri::command] fn move_recording_region(region:Region,app:tauri::AppHandle)->Result<(),String>{
    let state=app.state::<Shared>();
    if state.engine.snapshot().status!="paused"{return Err("仅暂停时可以移动录制区域".into());}
    let current={let settings=state.settings.lock().unwrap();settings.region}.ok_or("没有正在录制的区域")?;
    if region.width!=current.width||region.height!=current.height{return Err("移动区域不能改变大小".into());}
    if !selection::contained(region,platform::bounds()){return Err("选区无效或超出屏幕".into());}
    state.engine.move_region(region.x,region.y)?;
    {let mut settings=state.settings.lock().unwrap();settings.target=CaptureTarget::Region;settings.region=Some(region);settings.last_region=Some(region);settings.selecting=false;settings.moving=false;save_last_region(&settings.region_store,region);}
    if let Some(w)=app.get_webview_window("selector"){let _=w.hide();}
    let _=show_frame(&app,region);
    let _=show_controls(&app,region);
    publish(&app);Ok(())
}
#[tauri::command] fn get_history_thumbnail(id:String,state:State<Shared>)->Result<Option<String>,String>{state.settings.lock().unwrap().history.thumbnail(&id)}
#[tauri::command] fn get_recording_preview(id:String,app:tauri::AppHandle)->Result<model::RecordingPreview,String>{
    let preview=app.state::<Shared>().settings.lock().unwrap().history.preview(&id)?;
    app.asset_protocol_scope().allow_file(&preview.path).map_err(|e|e.to_string())?;Ok(preview)
}
#[tauri::command] fn copy_recording_path(id:String,app:tauri::AppHandle)->Result<(),String>{
    let path=app.state::<Shared>().settings.lock().unwrap().history.resolve(&id)?;if !path.is_file(){return Err("文件已不存在".into());}
    let owner=app.get_webview_window("main").ok_or("主窗口不可用")?.hwnd().map_err(|e|e.to_string())?;
    clipboard::copy_text(&path.to_string_lossy(),owner.0 as _)
}
#[tauri::command] fn copy_recording_file(id:String,app:tauri::AppHandle)->Result<(),String>{
    let path=app.state::<Shared>().settings.lock().unwrap().history.resolve(&id)?;if !path.is_file(){return Err("文件已不存在".into());}
    let owner=app.get_webview_window("main").ok_or("主窗口不可用")?.hwnd().map_err(|e|e.to_string())?;
    clipboard::copy_file(&path,owner.0 as _)
}
#[tauri::command] fn open_output_dir(state:State<Shared>)->Result<(),String>{platform::open_directory(&state.settings.lock().unwrap().output)}
#[tauri::command] fn rename_recording(id:String,name:String,app:tauri::AppHandle)->Result<(),String>{{let state=app.state::<Shared>();state.settings.lock().unwrap().history.rename(&id,&name)?;}publish(&app);Ok(())}
#[tauri::command] async fn prepare_recording(fps:u32,output_dir:String,options:Option<RecordingOptions>,app:tauri::AppHandle)->Result<(),String>{start_countdown(&app,fps,output_dir,options)}
#[tauri::command] fn cancel_countdown(app:tauri::AppHandle){let state=app.state::<Shared>();{let mut settings=state.settings.lock().unwrap();settings.cancelled=true;settings.countdown=None;}publish(&app);}
#[tauri::command] async fn start_recording(fps:u32,output_dir:String,app:tauri::AppHandle)->Result<(),String>{begin(&app,fps,output_dir)}
#[tauri::command] fn pause_recording(state:State<Shared>,app:tauri::AppHandle)->Result<(),String>{state.engine.pause()?;publish(&app);Ok(())}
#[tauri::command] fn resume_recording(state:State<Shared>,app:tauri::AppHandle)->Result<(),String>{cancel_move_if_selecting(&app);state.engine.resume()?;publish(&app);Ok(())}
#[tauri::command] fn stop_recording(state:State<Shared>,app:tauri::AppHandle)->Result<(),String>{state.engine.stop()?;publish(&app);Ok(())}
#[tauri::command] async fn choose_output_dir(app:tauri::AppHandle)->Result<Option<String>,String>{
    use tauri_plugin_dialog::DialogExt;
    {let state=app.state::<Shared>();let _lifecycle=state.lifecycle.try_lock().map_err(|_|"录制正在切换")?;if state.busy()||state.settings.lock().unwrap().selecting{return Err("录制中无法更改目录".into());}}
    let picker=app.clone();let selected=tauri::async_runtime::spawn_blocking(move||picker.dialog().file().blocking_pick_folder()).await.map_err(|e|e.to_string())?;
    if let Some(selected)=selected {let path=selected.into_path().map_err(|e|e.to_string())?;let state=app.state::<Shared>();let lifecycle=state.lifecycle.try_lock().map_err(|_|"录制正在切换")?;if state.busy(){return Err("录制中无法更改目录".into());}let store={let mut settings=state.settings.lock().unwrap();if settings.selecting{return Err("请先完成选区".into());}settings.output=path.clone();settings.output_store.clone()};save_output_dir(&store,&path);drop(lifecycle);state.refresh_history();publish(&app);return Ok(Some(path.to_string_lossy().into()));}Ok(None)
}
#[tauri::command] fn open_recording(id:String,state:State<Shared>)->Result<(),String>{let path=state.settings.lock().unwrap().history.resolve(&id)?;platform::open(&path,false)}
#[tauri::command] fn reveal_recording(id:String,state:State<Shared>)->Result<(),String>{let path=state.settings.lock().unwrap().history.resolve(&id)?;platform::open(&path,true)}
#[tauri::command] async fn delete_recording(id:String,app:tauri::AppHandle)->Result<(),String>{
    let state=app.state::<Shared>().inner().clone();let path=state.settings.lock().unwrap().history.resolve(&id)?;
    tauri::async_runtime::spawn_blocking(move||platform::recycle(&path)).await.map_err(|e|e.to_string())??;
    state.settings.lock().unwrap().history.remove(&id)?;publish(&app);Ok(())
}
#[tauri::command] async fn get_trim_session(id:String,app:tauri::AppHandle)->Result<trim::TrimSession,String>{
    tauri::async_runtime::spawn_blocking(move||{
        let state=app.state::<Shared>();
        let (path,name)={let settings=state.settings.lock().unwrap();let path=settings.history.resolve(&id)?;let name=settings.history.entries.iter().find(|e|e.id==id).map(|e|e.name.clone()).unwrap_or_else(||path.file_name().map(|n|n.to_string_lossy().into_owned()).unwrap_or_default());(path,name)};
        let bytes=std::fs::read(&path).map_err(|_|"文件已不存在或无法读取".to_string())?;
        trim::session_from_bytes(&id,&name,&bytes)
    }).await.map_err(|e|e.to_string())?
}
#[tauri::command] async fn preview_trim(id:String,keep:Vec<u32>,app:tauri::AppHandle)->Result<trim::TrimPreview,String>{
    tauri::async_runtime::spawn_blocking(move||{
        let path=app.state::<Shared>().settings.lock().unwrap().history.resolve(&id)?;
        let bytes=std::fs::read(&path).map_err(|_|"文件已不存在或无法读取".to_string())?;
        trim::preview_from_bytes(&bytes,&keep)
    }).await.map_err(|e|e.to_string())?
}
#[tauri::command] fn start_trim_thumbnails(id:String,indices:Vec<u32>,job_id:String,on_batch:tauri::ipc::Channel<trim_thumbnails::TrimEvent>,app:tauri::AppHandle)->Result<(),String>{
    let state=app.state::<Shared>().inner().clone();
    let path=state.settings.lock().unwrap().history.resolve(&id)?;
    let cancelled=state.trim_jobs.start(job_id.clone());
    tauri::async_runtime::spawn_blocking(move||{
        let result=(||{
            let bytes=std::fs::read(path).map_err(|_|"文件已不存在或无法读取".to_string())?;
            trim_thumbnails::stream_thumbnails(&bytes,&indices,&cancelled,|batch|on_batch.send(trim_thumbnails::TrimEvent::Batch(batch)).map_err(|e|e.to_string()))
        })();
        if !cancelled.load(Ordering::Relaxed){if let Err(error)=result{let _=on_batch.send(trim_thumbnails::TrimEvent::Failed{error});}}
        state.trim_jobs.cancel(&job_id);
    });
    Ok(())
}
#[tauri::command] fn cancel_trim_thumbnails(job_id:String,state:State<Shared>){state.trim_jobs.cancel(&job_id);}
#[tauri::command] async fn save_trim(id:String,keep:Vec<u32>,name:Option<String>,overwrite:Option<bool>,app:tauri::AppHandle)->Result<model::HistoryEntry,String>{
    tauri::async_runtime::spawn_blocking(move||{
        let state=app.state::<Shared>();
        let (path,stem,dir)={let settings=state.settings.lock().unwrap();let path=settings.history.resolve(&id)?;let fallback=path.file_name().map(|n|n.to_string_lossy().into_owned()).unwrap_or_default();let stem=trim::resolve_stem(name.as_deref(),&fallback);let dir=path.parent().map(|p|p.to_path_buf()).unwrap_or_else(||settings.output.clone());(path,stem,dir)};
        let bytes=std::fs::read(&path).map_err(|_|"文件已不存在或无法读取".to_string())?;
        let (out,duration)=if overwrite.unwrap_or(false){let duration=trim::overwrite_from_bytes(&bytes,&keep,&path)?;(path,duration)}else{trim::export_from_bytes(&bytes,&keep,&dir,&stem)?};
        let entry={let mut settings=state.settings.lock().unwrap();settings.history.add(&out,duration)?;settings.history.entries.first().cloned().ok_or("保存后未找到记录")?};
        publish(&app);
        Ok(entry)
    }).await.map_err(|e|e.to_string())?
}
#[tauri::command] async fn get_trim_frame(id:String,index:u32,app:tauri::AppHandle)->Result<String,String>{
    tauri::async_runtime::spawn_blocking(move||{
        let path=app.state::<Shared>().settings.lock().unwrap().history.resolve(&id)?;
        let bytes=std::fs::read(&path).map_err(|_|"文件已不存在或无法读取".to_string())?;
        trim::frame_png(&bytes,index as usize)
    }).await.map_err(|e|e.to_string())?
}

#[tauri::command] fn ui_check_artifact(path:String,state:State<Shared>)->Result<(),String>{let dir=state.check_dir.as_ref().ok_or("验证模式未启用")?;let source=std::fs::canonicalize(path).map_err(|e|e.to_string())?;let root=std::fs::canonicalize(dir).map_err(|e|e.to_string())?;if !source.starts_with(root){return Err("验证文件不在测试目录".into());}std::fs::copy(source,dir.join("ipc-smoke.gif")).map_err(|e|e.to_string())?;Ok(())}
#[tauri::command] fn ui_check_windows(app:tauri::AppHandle)->Result<serde_json::Value,String>{
    let state=app.state::<Shared>();let dir=state.check_dir.as_ref().ok_or("验证模式未启用")?;
    let invalid=dir.join("blocked-output");std::fs::write(&invalid,b"test").map_err(|e|e.to_string())?;
    let controls=app.get_webview_window("controls");let region=state.snapshot().region;
    let geometry=controls.as_ref().map(|w|serde_json::json!({"innerSize":w.inner_size().ok(),"outerSize":w.outer_size().ok(),"position":w.outer_position().ok(),"scaleFactor":w.scale_factor().ok(),"outside":region.is_some_and(|r|platform::outside(w,r)),"excluded":platform::excluded(w)}));
    Ok(serde_json::json!({"mainMinimized":app.get_webview_window("main").is_some_and(|w|w.is_minimized().unwrap_or(false)),"mainVisible":app.get_webview_window("main").is_some_and(|w|w.is_visible().unwrap_or(false)),"frameVisible":app.get_webview_window("frame").is_some_and(|w|w.is_visible().unwrap_or(false)),"controlsVisible":controls.is_some_and(|w|w.is_visible().unwrap_or(false)),"selectorVisible":app.get_webview_window("selector").is_some_and(|w|w.is_visible().unwrap_or(false)),"controlsGeometry":geometry,"workAreas":platform::monitors(),"invalidOutput":invalid.to_string_lossy(),"busy":state.busy()}))
}
#[tauri::command] fn ui_check_progress(stage:String,state:State<Shared>)->Result<(),String>{let dir=state.check_dir.as_ref().ok_or("验证模式未启用")?;std::fs::write(dir.join("progress.txt"),stage).map_err(|e|e.to_string())}
#[tauri::command] fn ui_check_main(action:String,app:tauri::AppHandle)->Result<(),String>{
    if app.state::<Shared>().check_dir.is_none(){return Err("验证模式未启用".into());}
    match action.as_str(){"restore"=>restore(&app),"close"=>{app.get_webview_window("main").ok_or("主窗口不存在")?.close().map_err(|e|e.to_string())?;},_=>return Err("未知窗口操作".into())}Ok(())
}
#[tauri::command] fn ui_check_controls(action:String,app:tauri::AppHandle)->Result<(),String>{
    if app.state::<Shared>().check_dir.is_none(){return Err("验证模式未启用".into());}
    let label=match action.as_str(){"pause"=>"暂停录制","resume"=>"继续录制","stop"=>"停止并保存",_=>return Err("未知控制操作".into())};
    let window=app.get_webview_window("controls").ok_or("控制条不存在")?;
    window.eval(&format!("document.querySelector('button[aria-label=\"{label}\"]')?.click()" )).map_err(|e|e.to_string())
}
#[tauri::command] async fn ui_check_shortcut(app:tauri::AppHandle)->Result<(),String>{
    if app.state::<Shared>().check_dir.is_none(){return Err("验证模式未启用".into());}start_shortcut(&app)
}
#[tauri::command] fn ui_check_target(action:String,app:tauri::AppHandle)->Result<serde_json::Value,String>{
    use windows_sys::Win32::UI::WindowsAndMessaging::*;
    let state=app.state::<Shared>();let dir=state.check_dir.as_ref().ok_or("验证模式未启用")?;
    let target:serde_json::Value=serde_json::from_str(&std::fs::read_to_string(dir.join("target.json")).map_err(|e|e.to_string())?).map_err(|e|e.to_string())?;
    let handle=target["handle"].as_u64().ok_or("测试窗口缺少句柄")?;let pid=target["processId"].as_u64().ok_or("测试窗口缺少进程")? as u32;
    unsafe{
        let hwnd=handle as usize as windows_sys::Win32::Foundation::HWND;let mut actual=0;GetWindowThreadProcessId(hwnd,&mut actual);
        let mut title=[0u16;128];let len=GetWindowTextW(hwnd,title.as_mut_ptr(),128);
        if actual!=pid||String::from_utf16_lossy(&title[..len.max(0) as usize])!="LightGif Smoke Target"{return Err("专用测试窗口已失效".into());}
        match action.as_str(){
            "info"=>{},
            "move"=>{SetWindowPos(hwnd,std::ptr::null_mut(),350,120,200,150,SWP_NOACTIVATE|SWP_NOZORDER);},
            "resize"=>{SetWindowPos(hwnd,std::ptr::null_mut(),350,120,240,240,SWP_NOACTIVATE|SWP_NOZORDER);},
            "minimize"=>{ShowWindowAsync(hwnd,SW_MINIMIZE);},
            "restore"=>{ShowWindowAsync(hwnd,SW_RESTORE);SetWindowPos(hwnd,std::ptr::null_mut(),100,100,200,150,SWP_NOACTIVATE|SWP_NOZORDER);},
            "fullscreen"=>{let displays=capture_targets::list_sources(&app)?.displays;let monitor=displays.iter().find(|m|m.current).or(displays.first()).ok_or("没有显示器")?.region;SetWindowPos(hwnd,HWND_TOPMOST,monitor.x,monitor.y,monitor.width as i32,monitor.height as i32,SWP_NOACTIVATE);},
            "close"=>{PostMessageW(hwnd,WM_CLOSE,0,0);},
            _=>return Err("未知测试动作".into())
        }
    }
    Ok(serde_json::json!({"handle":handle,"processId":pid}))
}
#[tauri::command] fn ui_check_named_artifact(id:String,name:String,state:State<Shared>)->Result<(),String>{
    let dir=state.check_dir.as_ref().ok_or("验证模式未启用")?;
    if !["window.gif","fullscreen.gif","large-region.gif","cursor-on.gif","cursor-off.gif","optimized.gif","default.gif"].contains(&name.as_str()){return Err("未知验收文件".into());}
    let source=std::fs::canonicalize(state.settings.lock().unwrap().history.resolve(&id)?).map_err(|e|e.to_string())?;
    if !source.starts_with(std::fs::canonicalize(dir).map_err(|e|e.to_string())?){return Err("不在测试目录".into());}
    std::fs::copy(source,dir.join(name)).map_err(|e|e.to_string())?;Ok(())
}
#[tauri::command] fn finish_ui_check(report:serde_json::Value,app:tauri::AppHandle)->Result<(),String>{let state=app.state::<Shared>();let dir=state.check_dir.as_ref().ok_or("验证模式未启用")?;std::fs::write(dir.join("ipc-check.json"),report.to_string()).map_err(|e|e.to_string())?;request_exit(&app);Ok(())}

pub fn run(){
    let ui_check=std::env::args().nth(1).is_some_and(|v|v=="--ui-check");
    let single_instance=if ui_check{
        None
    }else{
        let Some(instance)=platform::SingleInstance::acquire("local.lightgif.recorder") else{return;};
        Some(instance)
    };
    let mut context=tauri::generate_context!();
    if ui_check{context.config_mut().app.windows[0].url=WebviewUrl::App("index.html?ui-check=true".into());}
    let app=tauri::Builder::default().plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![conversion::pick_conversion_video,conversion::convert_video_to_gif,conversion::convert_gif_to_video,conversion::cancel_conversion,conversion::reveal_conversion,set_app_preferences,minimize_main,request_main_close,resolve_main_close,get_app_state,get_capture_sources,set_capture_target,set_recording_options,select_region,get_selection_context,set_region,cancel_selection,use_last_region,open_move_region,move_recording_region,get_history_thumbnail,get_recording_preview,copy_recording_path,copy_recording_file,open_output_dir,rename_recording,prepare_recording,cancel_countdown,start_recording,pause_recording,resume_recording,stop_recording,choose_output_dir,open_recording,reveal_recording,delete_recording,get_trim_session,get_trim_frame,start_trim_thumbnails,cancel_trim_thumbnails,preview_trim,save_trim,ui_check_artifact,ui_check_windows,ui_check_main,ui_check_target,ui_check_controls,ui_check_shortcut,ui_check_named_artifact,ui_check_progress,finish_ui_check])
        .setup(move |app|{
            if let Some(mut instance)=single_instance{
                let ui=app.handle().clone();
                instance.on_activate(move||{
                    let ui2=ui.clone();
                    let _=ui.run_on_main_thread(move||{
                        let current=ui2.state::<Shared>();
                        if !current.exiting.load(Ordering::SeqCst)&&!current.busy()&&!current.settings.lock().unwrap().selecting{
                            restore(&ui2);
                        }
                    });
                });
                app.manage(instance);
            }
            let exe=std::env::current_exe()?;let parent=exe.parent().unwrap();
            let portable_dist=parent.file_name().is_some_and(|v|v=="dist-tauri").then(||parent.parent().unwrap().join("dist"));
            let args:Vec<String>=std::env::args().collect();
            let check_dir=if args.get(1).is_some_and(|v|v=="--ui-check"){Some(PathBuf::from(args.get(2).ok_or("缺少验证目录")?))}else{None};
            let data=if let Some(dir)=&check_dir{std::fs::create_dir_all(dir)?;dir.join("history.json")}else{app.path().app_data_dir()?.join("recent-recordings.json")};
            let region_store=data.with_file_name("last-region.json");
            let last_region=load_last_region(&region_store);
            let output_store=data.with_file_name("output-dir.json");
            let options_store=data.with_file_name("recording-options.json");
            let options=std::fs::read_to_string(&options_store).ok().and_then(|text|serde_json::from_str::<RecordingOptions>(&text).ok()).filter(|options|options.validate().is_ok()).unwrap_or_default();
            let output=if let Some(dir)=&check_dir{dir.join("recordings")}else{load_output_dir(&output_store).or_else(||portable_dist.as_ref().map(|d|d.join("Recordings"))).unwrap_or_else(||app.path().video_dir().or_else(|_|app.path().document_dir()).or_else(|_|app.path().app_data_dir()).map(|d|d.join("GIF录制")).unwrap_or_else(|_|parent.join("Recordings")))};
            let import=if check_dir.is_some(){data.with_file_name("no-import")}else{portable_dist.unwrap_or_else(||parent.join("dist"))};
            let (initial_target,initial_region)=if check_dir.is_none(){
                match capture_targets::list_sources(app.handle()).ok().and_then(|sources|sources.windows.into_iter().next()){
                    Some(w)=>(CaptureTarget::Window{handle:w.handle,process_id:w.process_id},Some(w.region)),
                    None=>(CaptureTarget::Region,None),
                }
            }else{(CaptureTarget::Region,None)};
            let state=Arc::new(DesktopState{engine:Recorder::new(),settings:Mutex::new(Settings{preferences:PreferencesStore::load(data.with_file_name("app-preferences.json"),check_dir.is_some()),close_requested:false,control_warning:None,target:initial_target,options,options_store,region:initial_region,last_region,region_store,output,output_store,fps:options.fps,history:HistoryStore::load(data,&import),warning:None,selecting:false,pending:false,moving:false,countdown:None,cancelled:false}),lifecycle:Mutex::new(()),exiting:AtomicBool::new(false),starting:AtomicBool::new(false),session_active:AtomicBool::new(false),controls_relayout:AtomicBool::new(false),check_dir:check_dir.clone(),trim_jobs:trim_thumbnails::ThumbnailJobs::default()});
            app.manage(state.clone());
            app.manage(conversion::ConversionJobs::default());
            state.refresh_history();
            if let Some(dir)=&check_dir{if let Some(main)=app.get_webview_window("main"){std::fs::write(dir.join("boot-url.txt"),main.url()?.as_str())?;}}
            use tauri::{menu::MenuBuilder,tray::TrayIconBuilder};
            let menu=MenuBuilder::new(app).text("show","显示主窗口").text("pause","暂停 / 继续").text("stop","停止并保存").separator().text("quit","退出").build()?;
            TrayIconBuilder::new().icon(app.default_window_icon().unwrap().clone()).tooltip("GIF录制").menu(&menu).show_menu_on_left_click(false).on_menu_event(|app,event|match event.id().as_ref(){"show"=>restore(app),"pause"=>pause_toggle(app),"stop"=>stop_or_cancel(app),"quit"=>request_exit(app),_=>{}}).on_tray_icon_event(|tray,event|{if matches!(event,tauri::tray::TrayIconEvent::Click{button:tauri::tray::MouseButton::Left,button_state:tauri::tray::MouseButtonState::Up,..}){restore(tray.app_handle());}}).build(app)?;
            let main_config = &app.config().app.windows[0];
            let main_size = tauri::LogicalSize::new(main_config.width, main_config.height);
            let ticker=app.handle().clone();std::thread::spawn(move||{
                let mut history_scan=Instant::now();
                loop {std::thread::sleep(Duration::from_millis(200));if state.exiting.load(Ordering::SeqCst){break;}
                    state.commit_saved();
                    let idle_check=history_scan.elapsed()>=Duration::from_secs(2);
                    if idle_check{state.refresh_history();history_scan=Instant::now();}
                    let busy=state.workers_busy();
                    if !busy&&state.session_active.load(Ordering::SeqCst) {let ui=ticker.clone();let _=ticker.run_on_main_thread(move||{let current=ui.state::<Shared>();let Ok(_lifecycle)=current.lifecycle.try_lock() else{return;};if current.workers_busy()||!current.session_active.load(Ordering::SeqCst){return;}hide_recording_windows(&ui);let settled=current.engine.snapshot().status;{let mut settings=current.settings.lock().unwrap();if settled=="done"&&settings.target==CaptureTarget::Region{settings.region=None;}settings.pending=false;}reset_overlay(&ui);restore(&ui);current.session_active.store(false,Ordering::SeqCst);});}
                    let check=ticker.clone();let _=ticker.run_on_main_thread(move||{
                        if idle_check {
                            if let Some(main) = check.get_webview_window("main") {
                                platform::repair_main_window(&main, main_size);
                            }
                        }
                        let current=check.state::<Shared>();let recording=current.engine.snapshot();
                        let (region,countdown,changed,warning_changed,display)={let mut settings=current.settings.lock().unwrap();let changed=current.engine.is_busy()&&recording.region.is_some()&&recording.region!=settings.region;if changed{settings.region=recording.region;}let warning_changed=current.engine.is_busy()&&settings.control_warning!=recording.warning;if warning_changed{settings.control_warning=recording.warning.clone();}(settings.region,settings.countdown,changed,warning_changed,matches!(settings.target,CaptureTarget::Display{..}))};
                        let relayout=current.controls_relayout.swap(false,Ordering::SeqCst)&&(current.engine.is_busy()||countdown.is_some());
                        if let Some(region)=region{
                            if changed||warning_changed||relayout{let _=show_controls(&check,region);if changed&&!display{let _=show_frame(&check,region);}}
                            if countdown.is_none(){if let Some(w)=check.get_webview_window("controls"){if w.is_visible().unwrap_or(false)&&!controls_safe(&w,region){let _=w.hide();}}}
                        }
                    });publish(&ticker);
                }
            });
            install_hotkeys(app.handle().clone());Ok(())
        })
        .on_window_event(|window,event|{
            let app=window.app_handle();
            match event {
                tauri::WindowEvent::CloseRequested{api,..}=>{api.prevent_close();match window.label(){"main"=>request_main_close(app.clone()),"selector"=>cancel_selection(app.clone()),"controls"=>stop_or_cancel(app),_=>{}}},
                tauri::WindowEvent::Resized{..} if window.label()=="main"&&window.is_minimized().unwrap_or(false)=>{if app.state::<Shared>().settings.lock().unwrap().preferences.value.minimize_to_tray{let _=window.hide();}},
                tauri::WindowEvent::ScaleFactorChanged{..} if window.label()=="controls"=>{let _=window.hide();app.state::<Shared>().controls_relayout.store(true,Ordering::SeqCst);},_=>{}
            }
        }).build(context).expect("无法启动轻录 GIF");
    app.run(|app,event|if let tauri::RunEvent::ExitRequested{api,..}=event{if !app.state::<Shared>().exiting.load(Ordering::SeqCst){api.prevent_exit();request_exit(app);}});
}
fn install_hotkeys(app:tauri::AppHandle){
    std::thread::spawn(move||unsafe {
        use windows_sys::Win32::UI::{Input::KeyboardAndMouse::RegisterHotKey,WindowsAndMessaging::{GetMessageW,MSG,WM_HOTKEY}};
        let mut conflicts=Vec::new();for (id,key) in [(1,0x78u32),(2,0x77),(3,0x79)]{if RegisterHotKey(std::ptr::null_mut(),id,0x4006,key)==0{conflicts.push(format!("Ctrl+Shift+F{}",key-0x6f));}}
        if !conflicts.is_empty(){app.state::<Shared>().settings.lock().unwrap().warning=Some(format!("快捷键被占用，请使用控制条或托盘 {}",conflicts.join("、")));}
        let mut message:MSG=std::mem::zeroed();while GetMessageW(&mut message,std::ptr::null_mut(),0,0)>0 {if message.message==WM_HOTKEY{let action=message.wParam;let ui=app.clone();let _=app.run_on_main_thread(move||match action{1=>{let ui2=ui.clone();std::thread::spawn(move||{let _=start_shortcut(&ui2);});},2=>pause_toggle(&ui),3=>stop_or_cancel(&ui),_=>{}});}}
    });
}
fn start_shortcut(app:&tauri::AppHandle)->Result<(),String>{
    let state=app.state::<Shared>();let lifecycle=state.lifecycle.try_lock().map_err(|_|"录制正在切换")?;
    if state.busy(){return Err("已有录制正在进行".into());}
    let (choose,fps,path)={let settings=state.settings.lock().unwrap();if settings.selecting{return Err("请先完成选区".into());}(settings.target==CaptureTarget::Region&&settings.region.is_none(),settings.fps,settings.output.to_string_lossy().into_owned())};
    if choose{show_selector(app,true,false,None)}else{state.reserve_start_locked()?;drop(lifecycle);start_countdown_reserved(app,fps,path,None)}
}

#[cfg(test)]
mod tests {
    use super::*;
    fn state()->Shared {
        let root=std::env::temp_dir().join(format!("lightgif-lock-{}",std::process::id()));
        Arc::new(DesktopState{engine:Recorder::new(),settings:Mutex::new(Settings{
            preferences:PreferencesStore::load(root.join("app-preferences.json"),true),close_requested:false,control_warning:None,target:CaptureTarget::Region,options:RecordingOptions::default(),
            options_store:root.join("options.json"),region:None,last_region:None,region_store:root.join("region.json"),
            output:root.clone(),output_store:root.join("output-dir.json"),fps:10,history:HistoryStore::load(root.join("history.json"),&root),
            warning:None,selecting:false,pending:false,moving:false,countdown:None,cancelled:false,
        }),lifecycle:Mutex::new(()),exiting:AtomicBool::new(false),starting:AtomicBool::new(false),session_active:AtomicBool::new(false),controls_relayout:AtomicBool::new(false),check_dir:None,trim_jobs:trim_thumbnails::ThumbnailJobs::default()})
    }
    #[test]
    fn history_refresh_waits_for_idle(){
        let state=state();let root=std::env::temp_dir().join(format!("lightgif-idle-history-{}",std::process::id()));
        std::fs::create_dir_all(&root).unwrap();
        {let mut settings=state.settings.lock().unwrap();settings.output=root.clone();settings.history=HistoryStore::load(root.join("history.json"),&root.join("missing"));}
        std::fs::write(root.join("imported.gif"),b"GIF89a").unwrap();
        state.starting.store(true,Ordering::SeqCst);state.refresh_history();assert!(state.snapshot().history.is_empty());
        state.starting.store(false,Ordering::SeqCst);state.refresh_history();assert_eq!(state.snapshot().history.len(),1);
        std::fs::write(root.join("second.gif"),b"GIF89a").unwrap();
        state.session_active.store(true,Ordering::SeqCst);state.refresh_history();assert_eq!(state.snapshot().history.len(),1);
        state.session_active.store(false,Ordering::SeqCst);state.refresh_history();assert_eq!(state.snapshot().history.len(),2);
        std::fs::remove_dir_all(root).unwrap();
    }
    #[test]
    fn countdown_reservation_obeys_lifecycle(){
        let state=state();
        let _mutation=state.lifecycle.lock().unwrap();
        let contender=state.clone();
        assert!(std::thread::spawn(move||contender.reserve_start()).join().unwrap().is_err());
        assert!(!state.starting.load(Ordering::SeqCst));
    }
    #[test]
    fn completed_session_stays_busy_until_ui_cleanup(){
        let state=state();
        state.session_active.store(true,Ordering::SeqCst);
        assert!(!state.workers_busy());
        assert!(state.busy());
        assert!(state.reserve_start().is_err());
        assert!(!state.starting.load(Ordering::SeqCst));
        state.session_active.store(false,Ordering::SeqCst);
        assert!(!state.busy());
        state.reserve_start().unwrap();
    }
}
