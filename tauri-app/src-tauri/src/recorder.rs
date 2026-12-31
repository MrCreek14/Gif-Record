//! Recording engine: a capture thread feeds a bounded channel (capacity 2) to
//! an encoder thread that streams palette-indexed frames into a GIF file.
//! Pause/resume are epoch based; frames straddling a boundary are discarded.

use crate::capture::ScreenCapture;
#[cfg(test)]
use crate::capture::CapturedFrame;
use crate::model::{Region,CaptureTarget,RecordingOptions,OutputSize};
use crate::capture_targets::{resolve_target,TargetState};
use crate::palette;
use std::io::{BufWriter, Write};
use std::path::{Path, PathBuf};
use std::sync::mpsc::{sync_channel, Receiver, SyncSender, TrySendError};
use std::sync::{Arc, Mutex, atomic::{AtomicUsize, Ordering}};
use std::time::{Duration, Instant};

const VALID_FPS: [u32; 6] = [5, 10, 15, 20,24,30];
const QUEUE_CAP: usize = 2;
const MIN_GIF_DELAY: u16 = 1;
const MAX_GIF_DELAY: u16 = 65535;
fn frame_period(fps:u32)->Duration{Duration::from_secs_f64(1.0/fps as f64)}

#[derive(Clone, Copy, PartialEq, Eq, Debug, Default)]
enum Phase {
    #[default]
    Idle,
    Recording,
    Paused,
    Saving,
    Done,
    Error,
}

impl Phase {
    fn as_str(self) -> &'static str {
        match self {
            Phase::Idle => "idle",
            Phase::Recording => "recording",
            Phase::Paused => "paused",
            Phase::Saving => "saving",
            Phase::Done => "done",
            Phase::Error => "error",
        }
    }
}

struct State {
    phase: Phase,
    epoch: u64,
    frames: u64,
    dropped: u64,
    error: Option<String>,
    result: Option<SaveOutcome>,
    accumulated: Duration,
    run_since: Option<Instant>,
    region: Option<Region>,
    target: CaptureTarget,
    warning: Option<String>,
    output_size:Option<OutputSize>,
}

impl Default for State {
    fn default() -> Self {
        State {
            phase: Phase::Idle,
            epoch: 0,
            frames: 0,
            dropped: 0,
            error: None,
            result: None,
            accumulated: Duration::ZERO,
            run_since: None,
            region: None,
            target:CaptureTarget::Region,
            warning:None,
            output_size:None,
        }
    }
}

impl State {
    fn observe_target(&mut self,target:TargetState){
        match target {
            TargetState::Ready(region)=>{self.region=Some(region);if self.warning.as_deref()==Some("目标窗口已最小化，恢复后请继续"){self.warning=Some("目标窗口已恢复，请点击继续".into());}},
            TargetState::Minimized=>{if self.phase==Phase::Recording{self.accumulated=self.elapsed();self.run_since=None;self.phase=Phase::Paused;self.epoch=self.epoch.wrapping_add(1);}self.warning=Some("目标窗口已最小化，恢复后请继续".into());},
            TargetState::Closed=>{if matches!(self.phase,Phase::Recording|Phase::Paused){self.accumulated=self.elapsed();self.run_since=None;self.phase=Phase::Saving;self.epoch=self.epoch.wrapping_add(1);}self.warning=Some("目标窗口已关闭，正在保存".into());}
        }
    }
    /// Effective recording time, frozen while paused/saving/done/error.
    fn elapsed(&self) -> Duration {
        match self.run_since {
            Some(t) => self.accumulated + t.elapsed(),
            None => self.accumulated,
        }
    }
}

#[derive(Clone, Debug)]
pub struct RecordSnapshot {
    pub output_size:Option<OutputSize>,
    pub region:Option<Region>,
    pub warning:Option<String>,
    pub status: String,
    pub elapsed_ms: u64,
    pub frames: u64,
    pub dropped_frames: u64,
    pub error: Option<String>,
}

#[derive(Clone, Debug)]
pub struct SaveOutcome {
    pub path: PathBuf,
    pub duration_ms: u64,
    pub frames: u64,
}

struct FrameMsg {
    bgra: Vec<u8>,
    ts_ms: u64,
    width: u32,
    height: u32,
}

enum Source {
    Screen(Region,CaptureTarget,RecordingOptions),
    #[cfg(test)]
    Fake(Box<dyn FnMut() -> Result<CapturedFrame, String> + Send>),
}

struct Inner {
    state: Mutex<State>,
    workers: AtomicUsize,
}

struct WorkerGuard(Arc<Inner>);
impl Drop for WorkerGuard { fn drop(&mut self) { self.0.workers.fetch_sub(1,Ordering::AcqRel); } }

pub struct Recorder {
    inner: Arc<Inner>,
}

impl Recorder {
    pub fn new() -> Self {
        Recorder {
            inner: Arc::new(Inner {
                state: Mutex::new(State::default()),
                workers: AtomicUsize::new(0),
            }),
        }
    }

    /// Start a session. Non-blocking; fails if one is already running.
    pub fn start(&self, region: Region, fps: u32, output_dir: &Path) -> Result<(), String> {
        self.start_with_options(region,CaptureTarget::Region,RecordingOptions{fps,..Default::default()},output_dir)
    }
    pub fn start_with_options(&self,region:Region,target:CaptureTarget,options:RecordingOptions,output_dir:&Path)->Result<(),String>{options.validate()?;self.begin(region,options.fps,output_dir,Source::Screen(region,target,options))}

    pub fn pause(&self) -> Result<(), String> {
        let mut st = self.inner.state.lock().unwrap();
        if st.phase == Phase::Recording {
            let e = st.elapsed();
            st.accumulated = e;
            st.run_since = None;
            st.phase = Phase::Paused;
            st.epoch = st.epoch.wrapping_add(1);
        }
        Ok(())
    }

    pub fn resume(&self) -> Result<(), String> {
        let mut st = self.inner.state.lock().unwrap();
        if st.phase == Phase::Paused {
            match resolve_target(&st.target,st.region)?{TargetState::Ready(region)=>st.region=Some(region),TargetState::Minimized=>return Err("目标窗口仍已最小化".into()),TargetState::Closed=>return Err("目标窗口已关闭".into())}
            st.run_since = Some(Instant::now());
            st.warning=None;
            st.phase = Phase::Recording;
            st.epoch = st.epoch.wrapping_add(1);
        }
        Ok(())
    }

    /// Move the capture origin while paused; the output size never changes.
    pub fn move_region(&self, x: i32, y: i32) -> Result<(), String> {
        let mut st = self.inner.state.lock().unwrap();
        if st.phase != Phase::Paused {
            return Err("move region: recording is not paused".to_string());
        }
        if st.target!=CaptureTarget::Region{return Err("此来源不能移动选区".into());}
        let current = st.region.ok_or("move region: no active session")?;
        st.region = Some(Region { x, y, width: current.width, height: current.height });
        Ok(())
    }

    /// Non-blocking. Freezes the clock and hands off to the encoder (saving).
    pub fn stop(&self) -> Result<(), String> {
        let mut st = self.inner.state.lock().unwrap();
        if matches!(st.phase, Phase::Recording | Phase::Paused) {
            let e = st.elapsed();
            st.accumulated = e;
            st.run_since = None;
            st.phase = Phase::Saving;
            st.epoch = st.epoch.wrapping_add(1);
        }
        Ok(())
    }

    pub fn snapshot(&self) -> RecordSnapshot {
        let st = self.inner.state.lock().unwrap();
        RecordSnapshot {
            output_size:st.output_size,
            region:st.region,
            warning:st.warning.clone(),
            status: st.phase.as_str().to_string(),
            elapsed_ms: st.elapsed().as_millis() as u64,
            frames: st.frames,
            dropped_frames: st.dropped,
            error: st.error.clone(),
        }
    }

    pub fn is_busy(&self) -> bool { self.inner.workers.load(Ordering::Acquire) != 0 }

    /// Consume the saved result once; returns `None` afterwards.
    pub fn take_result(&self) -> Option<SaveOutcome> {
        let mut st = self.inner.state.lock().unwrap();
        st.result.take()
    }

    fn begin(
        &self,
        region: Region,
        fps: u32,
        output_dir: &Path,
        source: Source,
    ) -> Result<(), String> {
        if !VALID_FPS.contains(&fps) {
            return Err(format!("invalid fps {fps}"));
        }
        if !region.valid() {
            return Err("invalid capture region (minimum 16x16)".to_string());
        }
        {
            let mut st = self.inner.state.lock().unwrap();
            if self.inner.workers.load(Ordering::Acquire) != 0 { return Err("上一段录制正在结束，请稍候".into()); }
            match st.phase {
                Phase::Idle | Phase::Done | Phase::Error => {}
                _ => return Err("recorder is busy".to_string()),
            }
            if st.result.is_some() { return Err("上一段录制尚未提交".into()); }
            st.phase = Phase::Recording;
            st.epoch = st.epoch.wrapping_add(1);
            st.frames = 0;
            st.dropped = 0;
            st.error = None;
            st.accumulated = Duration::ZERO;
            st.run_since = Some(Instant::now());
            st.region = Some(region);
            let limit=match &source{Source::Screen(_,_,options)=>options.max_dimension,#[cfg(test)] Source::Fake(_)=>0};
            st.output_size=Some(crate::capture::output_size(region,limit));
            st.target=match &source{Source::Screen(_,target,_)=>target.clone(),#[cfg(test)] Source::Fake(_)=>CaptureTarget::Region};
            st.warning=None;
            self.inner.workers.store(2,Ordering::Release);
        }

        let (tx, rx) = sync_channel::<FrameMsg>(QUEUE_CAP);
        let period = frame_period(fps);
        let optimize_colors=match &source{Source::Screen(_,_,options)=>options.optimize_colors,#[cfg(test)] Source::Fake(_)=>false};

        let cap_inner = Arc::clone(&self.inner);
        let cap_guard = WorkerGuard(Arc::clone(&self.inner));
        let enc_guard = WorkerGuard(Arc::clone(&self.inner));
        std::thread::Builder::new()
            .name("gif-capture".to_string())
            .spawn(move || { let _guard=cap_guard; run_capture(cap_inner, tx, period, source); })
            .map_err(|e| {
                set_error(&self.inner, format!("spawn capture thread: {e}"));
                e.to_string()
            })?;

        let enc_inner = Arc::clone(&self.inner);
        let dir = output_dir.to_path_buf();
        std::thread::Builder::new()
            .name("gif-encoder".to_string())
            .spawn(move || { let _guard=enc_guard; run_encoder(enc_inner, rx, dir,optimize_colors); })
            .map_err(|e| {
                set_error(&self.inner, format!("spawn encoder thread: {e}"));
                e.to_string()
            })?;

        Ok(())
    }
}

impl Default for Recorder {
    fn default() -> Self {
        Self::new()
    }
}

fn set_error(inner: &Arc<Inner>, msg: String) {
    let mut st = inner.state.lock().unwrap();
    if st.phase == Phase::Error {
        return;
    }
    if st.run_since.is_some() {
        let e = st.elapsed();
        st.accumulated = e;
        st.run_since = None;
    }
    st.phase = Phase::Error;
    st.error = Some(msg);
    st.epoch = st.epoch.wrapping_add(1);
}

fn set_capture_error(inner: &Arc<Inner>, msg: String) {
    let mut st = inner.state.lock().unwrap();
    if st.frames > 0 && matches!(st.phase, Phase::Recording | Phase::Paused | Phase::Saving) {
        st.accumulated = st.elapsed();
        st.run_since = None;
        st.phase = Phase::Saving;
        st.warning = Some(format!("采集已结束，正在保存：{msg}"));
        st.epoch = st.epoch.wrapping_add(1);
    } else {
        drop(st);
        set_error(inner, msg);
    }
}

fn run_capture(inner: Arc<Inner>, tx: SyncSender<FrameMsg>, period: Duration, mut source: Source) {
    // GDI objects are created and dropped on this thread only.
    let mut screen: Option<ScreenCapture> = None;
    let mut next = Instant::now();
    let output=match &source{Source::Screen(region,_,options)=>Some(crate::capture::output_size(*region,options.max_dimension)),#[cfg(test)] Source::Fake(_)=>None};

    loop {
        let target=match &source{Source::Screen(_,target,_)=>Some(target),#[cfg(test)] Source::Fake(_)=>None};
        if let Some(target) = target {
            if *target!=CaptureTarget::Region {
                let region=inner.state.lock().unwrap().region;
                match resolve_target(target,region){Ok(next)=>inner.state.lock().unwrap().observe_target(next),Err(e)=>{set_capture_error(&inner,e);break;}}
            }
        }
        let (phase, epoch, active_region) = {
            let st = inner.state.lock().unwrap();
            (st.phase, st.epoch, st.region)
        };
        if !matches!(phase, Phase::Recording | Phase::Paused) {
            break;
        }
        if phase == Phase::Paused {
            std::thread::sleep(period.min(Duration::from_millis(50)));
            next = Instant::now();
            continue;
        }
        next += period;

        // Capture without holding the state lock.
        let frame = match &mut source {
            Source::Screen(region,_,options) => {
                // 暂停期间可能移动了选区；恢复采集时重建到新位置。
                if let Some(active) = active_region {
                    if active != *region {
                        *region = active;
                        if let Some(screen)=&mut screen {if let Err(e)=screen.set_region(active){set_capture_error(&inner,e);break;}}
                    }
                }
                if screen.is_none() {
                    match ScreenCapture::new_with_output(*region,output.unwrap(),options.record_cursor) {
                        Ok(s) => screen = Some(s),
                        Err(e) => {
                            set_capture_error(&inner, e);
                            break;
                        }
                    }
                }
                match screen.as_mut().unwrap().capture() {
                    Ok(f) => f,
                    Err(e) => {
                        set_capture_error(&inner, e);
                        break;
                    }
                }
            }
            #[cfg(test)]
            Source::Fake(f) => match f() {
                Ok(fr) => fr,
                Err(e) => {
                    set_capture_error(&inner, e);
                    break;
                }
            },
        };

        // Re-check phase/epoch: discard frames that crossed a pause/stop edge.
        {
            let mut st = inner.state.lock().unwrap();
            if st.phase != Phase::Recording || st.epoch != epoch {
                st.dropped = st.dropped.saturating_add(1);
            } else {
                let ts_ms = st.elapsed().as_millis() as u64;
                let msg = FrameMsg {
                    bgra: frame.bgra,
                    ts_ms,
                    width: frame.width,
                    height: frame.height,
                };
                match tx.try_send(msg) {
                    Ok(()) => st.frames = st.frames.saturating_add(1),
                    Err(TrySendError::Full(_)) => {
                        st.dropped = st.dropped.saturating_add(1);
                    }
                    Err(TrySendError::Disconnected(_)) => break,
                }
            }
        }

        let now = Instant::now();
        if next > now {
            std::thread::sleep(next - now);
        } else {
            next = now;
        }
    }
}

fn run_encoder(inner: Arc<Inner>, rx: Receiver<FrameMsg>, output_dir: PathBuf,optimize_colors:bool) {
    let (file, temp_path) = match create_temp(&output_dir) {
        Ok(v) => v,
        Err(e) => {
            set_error(&inner, e);
            return;
        }
    };

    let mut writer = Some(BufWriter::new(file));
    let mut stream: Option<GifStream<BufWriter<std::fs::File>>> = None;
    let mut quantizer = palette::RecordingQuantizer::default();

    for msg in rx.iter() {
        if inner.state.lock().unwrap().phase == Phase::Error {
            break;
        }
        if stream.is_none() {
            let w = writer.take().unwrap();
            match GifStream::new(w, msg.width as u16, msg.height as u16) {
                Ok(s) => stream = Some(s),
                Err(e) => {
                    set_error(&inner, e);
                    remove_temp(&temp_path);
                    return;
                }
            }
        }
        let res = quantizer.quantize(msg.bgra,msg.width,msg.height,optimize_colors)
            .and_then(|frame|stream.as_mut().unwrap().push(frame,msg.ts_ms));
        if let Err(e) = res {
            set_error(&inner, e);
            remove_temp(&temp_path);
            return;
        }
    }

    if inner.state.lock().unwrap().phase == Phase::Error {
        remove_temp(&temp_path);
        return;
    }

    let s = match stream.take() {
        Some(s) => s,
        None => {
            remove_temp(&temp_path);
            set_error(&inner, "no frames captured".to_string());
            return;
        }
    };

    let (final_ms, frames) = {
        let st = inner.state.lock().unwrap();
        (st.accumulated.as_millis() as u64, st.frames)
    };

    let mut w = match s.finish(final_ms) {
        Ok(w) => w,
        Err(e) => {
            set_error(&inner, e);
            remove_temp(&temp_path);
            return;
        }
    };
    if let Err(e) = w.flush().and_then(|_| w.get_ref().sync_all()) {
        set_error(&inner, format!("flush gif: {e}"));
        remove_temp(&temp_path);
        return;
    }
    drop(w);

    let stamp = chrono::Local::now()
        .format("%Y%m%d_%H%M%S_%3f")
        .to_string();
    match finalize_file(&temp_path, &output_dir, &stamp) {
        Ok(path) => {
            let mut st = inner.state.lock().unwrap();
            if st.phase == Phase::Saving {
                st.phase = Phase::Done;
                st.result = Some(SaveOutcome {
                    path,
                    duration_ms: final_ms,
                    frames,
                });
            }
        }
        Err(e) => {
            set_error(&inner, e);
            remove_temp(&temp_path);
        }
    }
}

fn create_temp(dir: &Path) -> Result<(std::fs::File, PathBuf), String> {
    std::fs::create_dir_all(dir).map_err(|e| format!("create output dir: {e}"))?;
    let pid = std::process::id();
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let path = dir.join(format!(".tmp_gif_{pid}_{nanos}.gif"));
    let file = std::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&path)
        .map_err(|e| format!("create temp file: {e}"))?;
    Ok((file, path))
}

fn remove_temp(path: &Path) {
    let _ = std::fs::remove_file(path);
}

/// Pick a non-colliding output name: `gif_<stamp>.gif`, then `_1`, `_2`, ...
pub fn unique_gif_name(existing: impl Fn(&str) -> bool, stamp: &str) -> String {
    let base = format!("gif_{stamp}.gif");
    if !existing(&base) {
        return base;
    }
    let mut n = 1u32;
    loop {
        let cand = format!("gif_{stamp}_{n}.gif");
        if !existing(&cand) {
            return cand;
        }
        n = n.saturating_add(1);
    }
}

/// Move the temp file into place without ever overwriting an existing file.
fn finalize_file(temp: &Path, dir: &Path, stamp: &str) -> Result<PathBuf, String> {
    loop {
        let name = unique_gif_name(|n| dir.join(n).exists(), stamp);
        let dest = dir.join(name);
        match move_new(temp, &dest) {
            Ok(()) => return Ok(dest),
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(e) => return Err(format!("rename gif: {e}")),
        }
    }
}

pub(crate) fn move_new(source:&Path,target:&Path)->std::io::Result<()> {
    use std::os::windows::ffi::OsStrExt;
    let source:Vec<u16>=source.as_os_str().encode_wide().chain(Some(0)).collect();
    let target:Vec<u16>=target.as_os_str().encode_wide().chain(Some(0)).collect();
    if unsafe { windows_sys::Win32::Storage::FileSystem::MoveFileW(source.as_ptr(),target.as_ptr()) } == 0 { return Err(std::io::Error::last_os_error()); }
    Ok(())
}

/// Streaming GIF writer: adaptive local palettes, delays derived from frame
/// timestamps, infinite loop.
pub(crate) struct GifStream<W: Write> {
    encoder: gif::Encoder<W>,
    prev: Option<(gif::Frame<'static>, u64)>,
    width: u16,
    height: u16,
    pre_encoded: bool,
}

impl<W: Write> GifStream<W> {
    pub(crate) fn new(w: W, width: u16, height: u16) -> Result<Self, String> {
        let mut encoder = gif::Encoder::new(w, width, height, &[])
            .map_err(|e| format!("gif encoder: {e}"))?;
        encoder
            .set_repeat(gif::Repeat::Infinite)
            .map_err(|e| format!("gif repeat: {e}"))?;
        Ok(GifStream {
            encoder,
            prev: None,
            width,
            height,
            pre_encoded: false,
        })
    }

    pub(crate) fn new_pre_encoded(w: W, width: u16, height: u16) -> Result<Self, String> {
        let mut stream = Self::new(w, width, height)?;
        stream.pre_encoded = true;
        Ok(stream)
    }

    /// Queue a frame; the previous one is written once its delay is known.
    pub(crate) fn push(&mut self, frame: gif::Frame<'static>, ts_ms: u64) -> Result<(), String> {
        let first = self.prev.is_none();
        if frame.width == 0 || frame.height == 0
            || u32::from(frame.left) + u32::from(frame.width) > u32::from(self.width)
            || u32::from(frame.top) + u32::from(frame.height) > u32::from(self.height)
            || (first && (frame.left != 0 || frame.top != 0 || frame.width != self.width
                || frame.height != self.height || frame.transparent.is_some())) {
            return Err("GIF 帧尺寸与画布不一致".into());
        }
        if let Some((prev, prev_ts)) = self.prev.take() {
            let diff = ((ts_ms + 5) / 10).saturating_sub((prev_ts + 5) / 10);
            self.write(prev, diff)?;
        }
        self.prev = Some((frame, if first { 0 } else { ts_ms }));
        Ok(())
    }

    /// Write the final frame and the GIF trailer.
    pub(crate) fn finish(mut self, final_ts_ms: u64) -> Result<W, String> {
        if let Some((prev, prev_ts)) = self.prev.take() {
            let diff = ((final_ts_ms + 5) / 10).saturating_sub((prev_ts + 5) / 10);
            self.write(prev, diff)?;
        }
        self.encoder
            .into_inner()
            .map_err(|e| format!("gif trailer: {e}"))
    }

    fn write(&mut self, mut frame: gif::Frame<'static>, ticks: u64) -> Result<(), String> {
        frame.delay = ticks.clamp(MIN_GIF_DELAY as u64, MAX_GIF_DELAY as u64) as u16;
        let result = if self.pre_encoded {
            self.encoder.write_lzw_pre_encoded_frame(&frame)
        } else {
            self.encoder.write_frame(&frame)
        };
        result.map_err(|e| format!("gif frame: {e}"))
    }
}

#[cfg(test)]
impl Recorder {
    fn start_fake(
        &self,
        region: Region,
        fps: u32,
        dir: &Path,
        source: Source,
    ) -> Result<(), String> {
        self.begin(region, fps, dir, source)
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn capture_error_preserves_captured_frames(){
        let dir=tmp_dir("capture-failure");let rec=Recorder::new();let mut count=0;
        let source=Source::Fake(Box::new(move||{count+=1;if count>3{return Err("目标消失".into());}Ok(CapturedFrame{width:8,height:8,bgra:vec![255;8*8*4]})}));
        rec.start_fake(region(),20,&dir,source).unwrap();wait_status(&rec,"done",5000);
        let result=rec.take_result().unwrap();assert!(result.path.is_file());assert!(result.frames>=1);
        std::fs::remove_dir_all(dir).unwrap();
    }
    #[test]
    fn fps_24_30_use_precise_period(){assert_eq!(super::frame_period(24),Duration::from_secs_f64(1.0/24.0));assert_eq!(super::frame_period(30),Duration::from_secs_f64(1.0/30.0));}
    #[test]
    fn window_lifecycle_freezes_and_saves(){
        let mut state=State{phase:Phase::Recording,run_since:Some(Instant::now()),..Default::default()};
        state.observe_target(TargetState::Minimized);let frozen=state.elapsed();
        assert_eq!(state.phase,Phase::Paused);assert!(state.run_since.is_none());
        state.observe_target(TargetState::Ready(region()));assert_eq!(state.phase,Phase::Paused);assert_eq!(state.elapsed(),frozen);
        state.observe_target(TargetState::Closed);assert_eq!(state.phase,Phase::Saving);assert_eq!(state.elapsed(),frozen);
    }
    #[test]
    fn new_frame_rates_are_supported() {
        for fps in [24,30] {
            let dir=tmp_dir("fps");let rec=Recorder::new();
            rec.start_fake(region(),fps,&dir,fake_source()).unwrap();
            std::thread::sleep(Duration::from_millis(100));rec.stop().unwrap();
            wait_status(&rec,"done",5000);
            assert!(rec.take_result().unwrap().path.is_file());
            std::fs::remove_dir_all(dir).unwrap();
        }
    }
    #[test]
    fn fractional_frame_rate_preserves_duration() {
        let mut stream=GifStream::new(Vec::new(),4,4).unwrap();
        for index in 0..32 {stream.push(palette::quantize_bgra(&vec![index as u8;64],4,4,false).unwrap(),index*66).unwrap();}
        let bytes=stream.finish(2112).unwrap();
        let mut reader=gif::DecodeOptions::new().read_info(&bytes[..]).unwrap();
        let mut duration=0u64;while let Some(frame)=reader.read_next_frame().unwrap(){duration+=u64::from(frame.delay)*10;}
        assert!(duration.abs_diff(2112)<=10,"GIF duration {duration}");
    }
    #[test]
    fn atomic_move_preserves_existing_file() {
        let dir=std::env::temp_dir().join(format!("gif-move-{}",std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let source=dir.join("new.tmp");let target=dir.join("existing.gif");
        std::fs::write(&source,b"new").unwrap();std::fs::write(&target,b"original").unwrap();
        assert!(super::move_new(&source,&target).is_err());
        assert_eq!(std::fs::read(&target).unwrap(),b"original");
        assert_eq!(std::fs::read(&source).unwrap(),b"new");
        std::fs::remove_file(source).unwrap();std::fs::remove_file(target).unwrap();std::fs::remove_dir(dir).unwrap();
    }
    use super::*;
    use crate::model::Region;

    fn region() -> Region {
        Region {
            x: 0,
            y: 0,
            width: 16,
            height: 16,
        }
    }

    fn tmp_dir(tag: &str) -> PathBuf {
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("gif_rec_{tag}_{nanos}"));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn fake_source() -> Source {
        Source::Fake(Box::new(|| {
            Ok(CapturedFrame {
                width: 8,
                height: 8,
                bgra: vec![10u8; 8 * 8 * 4],
            })
        }))
    }

    fn wait_status(rec: &Recorder, want: &str, ms: u64) {
        let start = Instant::now();
        loop {
            let s = rec.snapshot();
            if s.status == want {
                return;
            }
            if start.elapsed() > Duration::from_millis(ms) {
                panic!("timeout waiting for {want}, got {} ({:?})", s.status, s.error);
            }
            std::thread::sleep(Duration::from_millis(5));
        }
    }

    #[test]
    fn unique_name_avoids_collisions() {
        let set = vec!["gif_s.gif".to_string(), "gif_s_1.gif".to_string()];
        let name = unique_gif_name(|n| set.iter().any(|x| x == n), "s");
        assert_eq!(name, "gif_s_2.gif");

        let none: Vec<String> = Vec::new();
        assert_eq!(unique_gif_name(|n| none.iter().any(|x| x == n), "s"), "gif_s.gif");
    }

    #[test]
    fn gif_stream_delays_and_loop() {
        let mut s = GifStream::new(Vec::new(), 4, 4).unwrap();
        s.push(palette::quantize_bgra(&[0;64],4,4,false).unwrap(), 0).unwrap();
        s.push(palette::quantize_bgra(&[255;64],4,4,false).unwrap(), 100).unwrap();
        let bytes = s.finish(250).unwrap();
        // Infinite loop writes the NETSCAPE2.0 application extension.
        assert!(bytes.windows(11).any(|w| w == b"NETSCAPE2.0"));

        let mut opts = gif::DecodeOptions::new();
        opts.set_color_output(gif::ColorOutput::Indexed);
        let mut dec = opts.read_info(&bytes[..]).unwrap();
        let mut delays = Vec::new();
        while let Some(f) = dec.read_next_frame().unwrap() {
            delays.push(f.delay);
        }
        assert_eq!(delays, vec![10, 15]);
    }

    #[test]
    fn local_palettes_replace_pixels_without_blending() {
        let mut stream = GifStream::new(Vec::new(), 4, 4).unwrap();
        let colors = [[59,66,80], [210,183,168], [143,165,181]];
        for (i, rgb) in colors.iter().enumerate() {
            let bgra = [rgb[2],rgb[1],rgb[0],0].repeat(16);
            stream.push(palette::quantize_bgra(&bgra,4,4,false).unwrap(),i as u64 * 100).unwrap();
        }
        let bytes = stream.finish(300).unwrap();
        let mut options = gif::DecodeOptions::new();
        options.set_color_output(gif::ColorOutput::RGBA);
        let mut reader = options.read_info(&bytes[..]).unwrap();
        for rgb in colors {
            let frame = reader.read_next_frame().unwrap().unwrap();
            assert_eq!(frame.delay,10);
            assert_eq!(frame.transparent,None);
            for p in frame.buffer.chunks_exact(4) {
                assert_eq!(p,[rgb[0],rgb[1],rgb[2],255]);
            }
        }
        assert!(reader.read_next_frame().unwrap().is_none());
    }

    #[test]
    fn gif_stream_rejects_different_canvas_sizes() {
        let mut stream = GifStream::new(Vec::new(),4,4).unwrap();
        let frame = palette::quantize_bgra(&[0;48],4,3,false).unwrap();
        assert!(stream.push(frame,0).is_err());
    }

    #[test]
    fn delta_frames_decode_with_correct_pixels_delays_and_loop_reset() {
        let mut quantizer = palette::RecordingQuantizer::default();
        let mut stream = GifStream::new(Vec::new(), 16, 16).unwrap();
        let base = [80, 66, 59, 0].repeat(256);
        let mut changed = base.clone();
        for i in [2 * 16 + 3, 12 * 16 + 13] {
            changed[i * 4..i * 4 + 4].copy_from_slice(&[55, 35, 235, 0]);
        }
        let sources = [base.clone(), changed.clone(), changed, base];
        for (i, source) in sources.iter().enumerate() {
            stream.push(quantizer.quantize(source.clone(), 16, 16, false).unwrap(), i as u64 * 70).unwrap();
        }
        let mut outside = quantizer.quantize(sources[0].clone(), 16, 16, false).unwrap();
        outside.left = 16;
        assert!(stream.push(outside, 280).is_err());
        let bytes = stream.finish(280).unwrap();
        let mut options = gif::DecodeOptions::new();
        options.set_color_output(gif::ColorOutput::RGBA);
        let mut reader = options.read_info(&bytes[..]).unwrap();
        let mut canvas = vec![[0u8; 4]; 256];
        for (i, source) in sources.iter().enumerate() {
            let frame = reader.read_next_frame().unwrap().unwrap();
            assert_eq!(frame.delay, 7);
            assert_eq!(frame.dispose, gif::DisposalMethod::Keep);
            if i == 0 { assert_eq!((frame.width, frame.height, frame.transparent), (16, 16, None)); }
            if i == 1 { assert!(frame.transparent.is_some()); assert_eq!((frame.left, frame.top), (3, 2)); }
            if i == 2 { assert_eq!((frame.width, frame.height), (1, 1)); }
            for y in 0..frame.height as usize {
                for x in 0..frame.width as usize {
                    let offset = (y * frame.width as usize + x) * 4;
                    let p = &frame.buffer[offset..offset + 4];
                    if p[3] != 0 { canvas[(frame.top as usize + y) * 16 + frame.left as usize + x].copy_from_slice(p); }
                }
            }
            for (actual, p) in canvas.iter().zip(source.chunks_exact(4)) {
                assert_eq!(*actual, [p[2], p[1], p[0], 255]);
            }
        }
        assert!(reader.read_next_frame().unwrap().is_none());
        // The first frame is opaque and covers the canvas on every loop.
        assert_eq!(canvas, vec![[59, 66, 80, 255]; 256]);
    }

    #[test]
    fn lifecycle_pause_resume_stop() {
        let dir = tmp_dir("life");
        let rec = Recorder::new();
        rec.start_fake(region(), 20, &dir, fake_source()).unwrap();

        std::thread::sleep(Duration::from_millis(180));
        let s = rec.snapshot();
        assert_eq!(s.status, "recording");
        assert!(s.frames >= 1, "expected frames, got {}", s.frames);

        // only one session at a time
        assert!(rec.start_fake(region(), 20, &dir, fake_source()).is_err());

        // pause freezes the clock and stops new frames
        rec.pause().unwrap();
        assert_eq!(rec.snapshot().status, "paused");
        let frozen_elapsed = rec.snapshot().elapsed_ms;
        let frozen_frames = rec.snapshot().frames;
        std::thread::sleep(Duration::from_millis(150));
        assert_eq!(rec.snapshot().elapsed_ms, frozen_elapsed);
        assert_eq!(rec.snapshot().frames, frozen_frames);

        rec.resume().unwrap();
        assert_eq!(rec.snapshot().status, "recording");
        std::thread::sleep(Duration::from_millis(120));

        rec.stop().unwrap();
        assert_eq!(rec.snapshot().status, "saving");
        wait_status(&rec, "done", 5000);

        let out = rec.take_result().expect("save outcome");
        assert!(out.path.exists());
        assert!(out.frames >= 1);
        assert!(rec.take_result().is_none());

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn completed_result_survives_next_start() {
        let dir=tmp_dir("pending");let rec=Recorder::new();
        rec.start_fake(region(),20,&dir,fake_source()).unwrap();
        std::thread::sleep(Duration::from_millis(100));rec.stop().unwrap();
        wait_status(&rec,"done",5000);
        let deadline=Instant::now()+Duration::from_secs(5);
        while rec.is_busy() {assert!(Instant::now()<deadline);std::thread::sleep(Duration::from_millis(1));}
        assert!(rec.start_fake(region(),20,&dir,fake_source()).is_err());
        let first=rec.take_result().unwrap();assert!(first.path.is_file());
        rec.start_fake(region(),20,&dir,fake_source()).unwrap();
        std::thread::sleep(Duration::from_millis(100));rec.stop().unwrap();wait_status(&rec,"done",5000);
        let second=rec.take_result().unwrap();assert_ne!(first.path,second.path);
        std::fs::remove_file(first.path).unwrap();std::fs::remove_file(second.path).unwrap();std::fs::remove_dir(dir).unwrap();
    }

    #[test]
    fn controls_are_idempotent_when_idle() {
        let rec = Recorder::new();
        rec.pause().unwrap();
        rec.resume().unwrap();
        rec.stop().unwrap();
        assert_eq!(rec.snapshot().status, "idle");
        assert!(rec.take_result().is_none());
    }

    #[test]
    fn move_region_only_while_paused_and_keeps_size() {
        let dir = tmp_dir("move");
        let rec = Recorder::new();
        let start = Region { x: 10, y: 20, width: 200, height: 150 };
        rec.start_fake(start, 20, &dir, fake_source()).unwrap();
        std::thread::sleep(Duration::from_millis(120));
        assert!(rec.move_region(50, 60).is_err(), "recording must reject moves");
        rec.pause().unwrap();
        rec.move_region(50, 60).unwrap();
        let moved = rec.inner.state.lock().unwrap().region.unwrap();
        assert_eq!(moved, Region { x: 50, y: 60, width: 200, height: 150 });
        rec.resume().unwrap();
        assert!(rec.move_region(1, 1).is_err(), "resumed recording must reject moves");
        std::thread::sleep(Duration::from_millis(100));
        rec.stop().unwrap();
        wait_status(&rec, "done", 5000);
        let out = rec.take_result().unwrap();
        assert!(out.path.exists());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn invalid_fps_is_rejected() {
        let rec = Recorder::new();
        assert!(rec.start(region(), 7, Path::new(".")).is_err());
    }
}
