use crate::{
    media_foundation::{MediaFoundation, VideoReader, VideoWriter, TICKS_PER_MS},
    palette::quantize_bgra,
    recorder::{move_new, GifStream},
    trim::{raw_frame, Compositor},
};
use serde::{Deserialize, Serialize};
use std::{
    fs::{self, File},
    io::{BufReader, BufWriter, ErrorKind, Write},
    ops::Range,
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, AtomicU64, Ordering},
        Arc, Mutex,
    },
    thread,
};
use tauri::{ipc::Channel, AppHandle, Manager, State, WebviewWindow};
use tauri_plugin_dialog::DialogExt;

use crate::{platform, publish, Shared};

const MAX_PIXELS: u64 = 4096 * 4096;
const CANCELLED: &str = "已取消转换";

#[derive(Default)]
pub struct ConversionJobs(Mutex<Option<Arc<AtomicBool>>>);

impl ConversionJobs {
    pub fn start(&self, exiting: &AtomicBool) -> Result<ConversionJob<'_>, String> {
        let mut active = self.0.lock().unwrap();
        if exiting.load(Ordering::SeqCst) {
            return Err("应用正在退出".into());
        }
        if active.is_some() {
            return Err("已有转换任务正在运行".into());
        }
        let cancelled = Arc::new(AtomicBool::new(false));
        *active = Some(cancelled.clone());
        Ok(ConversionJob {
            jobs: self,
            cancelled,
        })
    }

    pub fn cancel(&self) {
        if let Some(cancelled) = self.0.lock().unwrap().as_ref() {
            cancelled.store(true, Ordering::Relaxed);
        }
    }

    pub fn active(&self) -> bool {
        self.0.lock().unwrap().is_some()
    }
}

pub struct ConversionJob<'a> {
    jobs: &'a ConversionJobs,
    pub cancelled: Arc<AtomicBool>,
}

impl Drop for ConversionJob<'_> {
    fn drop(&mut self) {
        self.jobs.0.lock().unwrap().take();
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VideoSource {
    path: PathBuf,
    name: String,
    width: u32,
    height: u32,
    duration_ms: u64,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VideoOptions {
    start_ms: i64,
    end_ms: Option<i64>,
    fps: u32,
    max_dimension: u32,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConversionResult {
    path: PathBuf,
    name: String,
}

impl ConversionResult {
    pub fn new(path: PathBuf) -> Self {
        let name = path.file_name().unwrap().to_string_lossy().into_owned();
        Self { path, name }
    }
}

#[tauri::command]
pub async fn pick_conversion_video(window: WebviewWindow) -> Result<Option<VideoSource>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        window
            .dialog()
            .file()
            .set_parent(&window)
            .add_filter("MP4 视频", &["mp4"])
            .blocking_pick_file()
            .map(|file| video_info(file.into_path().map_err(|error| error.to_string())?))
            .transpose()
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn convert_video_to_gif(
    path: PathBuf,
    options: VideoOptions,
    on_progress: Channel<Option<u8>>,
    app: AppHandle,
) -> Result<ConversionResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<Shared>();
        let jobs = app.state::<ConversionJobs>();
        let job = jobs.start(&state.exiting)?;
        let output = state.settings.lock().unwrap().output.clone();
        let _ = on_progress.send(Some(0));
        let (saved, duration) =
            video_to_gif(&path, &output, &options, &job.cancelled, |percent| {
                let _ = on_progress.send(Some(percent));
            })?;
        {
            let mut settings = state.settings.lock().unwrap();
            if let Err(error) = settings.history.add(&saved, duration) {
                settings.warning = Some(format!("最近记录保存失败（{error}）"));
            }
        }
        publish(&app);
        Ok(ConversionResult::new(saved))
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn convert_gif_to_video(
    id: String,
    on_progress: Channel<Option<u8>>,
    app: AppHandle,
) -> Result<ConversionResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<Shared>();
        let jobs = app.state::<ConversionJobs>();
        let job = jobs.start(&state.exiting)?;
        let path = state.settings.lock().unwrap().history.resolve(&id)?;
        let _ = on_progress.send(None);
        gif_to_video(&path, &job.cancelled).map(ConversionResult::new)
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub fn cancel_conversion(jobs: State<ConversionJobs>) {
    jobs.cancel();
}

#[tauri::command]
pub fn reveal_conversion(path: PathBuf) -> Result<(), String> {
    platform::open(&path, true)
}

pub fn video_info(path: PathBuf) -> Result<VideoSource, String> {
    let _media = start_media()?;
    let reader = open_video(&path)?;
    let (width, height) = reader.dimensions();
    validate_size(width, height)?;
    let name = path
        .file_name()
        .ok_or("视频文件名无效")?
        .to_string_lossy()
        .into_owned();
    Ok(VideoSource {
        path,
        name,
        width,
        height,
        duration_ms: (reader.duration as u64).div_ceil(TICKS_PER_MS as u64),
    })
}

pub fn video_to_gif(
    source: &Path,
    directory: &Path,
    options: &VideoOptions,
    cancelled: &AtomicBool,
    mut progress: impl FnMut(u8),
) -> Result<(PathBuf, u64), String> {
    let _media = start_media()?;
    let mut reader = open_video(source)?;
    let (width, height) = reader.dimensions();
    validate_size(width, height)?;
    if !matches!(options.fps, 10 | 15 | 24 | 30)
        || !matches!(options.max_dimension, 0 | 960 | 1280 | 1920)
    {
        return Err("GIF 转换参数无效".into());
    }
    let start = options.start_ms.saturating_mul(TICKS_PER_MS);
    let end = options.end_ms.map_or(reader.duration, |ms| {
        ms.saturating_mul(TICKS_PER_MS).min(reader.duration)
    });
    if start < 0 || end <= start {
        return Err("请选择有效的视频时间范围".into());
    }
    if start > 0 {
        reader
            .seek(start)
            .map_err(|error| format!("定位视频时间失败（{error}）"))?;
    }
    let batch_size = gif_batch_size(width, height);
    let (width, height) = fit_size(width, height, options.max_dimension);
    let temp = TempOutput::new(directory, "gif")?;
    let file = File::create(&temp.path).map_err(|error| format!("创建 GIF 文件失败（{error}）"))?;
    let mut gif = GifStream::new_pre_encoded(BufWriter::new(file), width as u16, height as u16)?;
    let mut batch = Vec::with_capacity(batch_size);
    let mut previous = None;
    let mut frame_number = 0i64;
    let mut last_percent = 0;
    let step = |number| {
        start.saturating_add(
            (i128::from(number) * 1_000 * i128::from(TICKS_PER_MS) / i128::from(options.fps))
                .min(i128::from(i64::MAX)) as i64,
        )
    };
    let mut write_frame = |frame, number| {
        ensure_active(cancelled)?;
        let offset = step(number) - start;
        gif.push(frame, (offset / TICKS_PER_MS) as u64)?;
        let percent = (100 * i128::from(offset) / i128::from(end - start)).min(99) as u8;
        if percent > last_percent {
            last_percent = percent;
            progress(percent);
        }
        Ok(())
    };
    let mut queue_until = |limit, reader: &VideoReader, sample: &_, stride| {
        if step(frame_number) >= limit {
            return Ok::<(), String>(());
        }
        ensure_active(cancelled)?;
        let frame = reader.pixels(sample, stride)?;
        let first = frame_number;
        while step(frame_number) < limit {
            frame_number += 1;
        }
        batch.push((frame, first..frame_number));
        if batch.len() == batch_size {
            encode_gif_batch(&mut batch, (width, height), cancelled, &mut write_frame)?;
        }
        Ok(())
    };
    while let Some((timestamp, sample, stride)) = reader.next(cancelled)? {
        let limit = timestamp.min(end);
        if let Some((previous_sample, previous_stride)) = &previous {
            queue_until(limit, &reader, previous_sample, *previous_stride)?;
        } else {
            queue_until(limit, &reader, &sample, stride)?;
        }
        if timestamp >= end {
            break;
        }
        previous = Some((sample, stride));
    }
    if let Some((sample, stride)) = previous {
        queue_until(end, &reader, &sample, stride)?;
    }
    if frame_number == 0 {
        return Err("所选时间内没有可用的视频画面".into());
    }
    encode_gif_batch(&mut batch, (width, height), cancelled, &mut write_frame)?;
    let duration_ms = ((end - start) as u64).div_ceil(TICKS_PER_MS as u64);
    gif.finish(duration_ms)?
        .flush()
        .map_err(|error| format!("写入 GIF 文件失败（{error}）"))?;
    let path = temp.save(source, directory, "gif", cancelled)?;
    Ok((path, duration_ms))
}

fn gif_batch_size(width: u32, height: u32) -> usize {
    let threads = thread::available_parallelism().map_or(1, |count| count.get());
    // 给解码和界面留核
    let cpu_limit = threads.saturating_sub(1).clamp(1, 4);
    let bytes_per_frame = width as usize * height as usize * 8;
    let memory_limit = (128 * 1024 * 1024 / bytes_per_frame).max(1);
    cpu_limit.min(memory_limit)
}

fn encode_gif_batch(
    batch: &mut Vec<(image::RgbaImage, Range<i64>)>,
    (width, height): (u32, u32),
    cancelled: &AtomicBool,
    mut write: impl FnMut(gif::Frame<'static>, i64) -> Result<(), String>,
) -> Result<(), String> {
    if batch.len() == 1 {
        let (image, frames) = batch.pop().unwrap();
        let frame = encode_gif_frame(image, (width, height), cancelled)?;
        return write_gif_frames(frame, frames, write);
    }

    thread::scope(|scope| {
        let mut workers = Vec::with_capacity(batch.len());
        for (image, frames) in batch.drain(..) {
            let worker = thread::Builder::new()
                .spawn_scoped(scope, move || {
                    encode_gif_frame(image, (width, height), cancelled)
                })
                .map_err(|error| format!("启动 GIF 编码线程失败（{error}）"))?;
            workers.push((worker, frames));
        }
        for (worker, frames) in workers {
            let frame = worker.join().map_err(|_| "GIF 编码线程异常结束")??;
            write_gif_frames(frame, frames, &mut write)?;
        }
        Ok(())
    })
}

fn encode_gif_frame(
    image: image::RgbaImage,
    (width, height): (u32, u32),
    cancelled: &AtomicBool,
) -> Result<gif::Frame<'static>, String> {
    ensure_active(cancelled)?;
    let image = if image.dimensions() == (width, height) {
        image
    } else {
        image::imageops::resize(&image, width, height, image::imageops::FilterType::Triangle)
    };
    let mut frame = quantize_bgra(image.as_raw(), width, height, true)?;
    ensure_active(cancelled)?;
    frame.make_lzw_pre_encoded();
    Ok(frame)
}

fn write_gif_frames(
    frame: gif::Frame<'static>,
    mut frames: Range<i64>,
    mut write: impl FnMut(gif::Frame<'static>, i64) -> Result<(), String>,
) -> Result<(), String> {
    let last = frames.next_back().unwrap();
    for number in frames {
        write(frame.clone(), number)?;
    }
    write(frame, last)
}

pub fn gif_to_video(source: &Path, cancelled: &AtomicBool) -> Result<PathBuf, String> {
    let directory = source.parent().ok_or("无法确定 GIF 所在目录")?;
    let file = File::open(source).map_err(|error| format!("打开 GIF 失败（{error}）"))?;
    let mut options = gif::DecodeOptions::new();
    options.set_color_output(gif::ColorOutput::RGBA);
    let mut reader = options
        .read_info(BufReader::new(file))
        .map_err(|error| format!("读取 GIF 失败（{error}）"))?;
    let (width, height) = (reader.width(), reader.height());
    validate_size(u32::from(width), u32::from(height))?;
    let (padded_width, padded_height) = (video_dimension(width), video_dimension(height));
    validate_size(padded_width, padded_height)?;
    let _media = start_media()?;
    let temp = TempOutput::new(directory, "mp4")?;
    let writer = VideoWriter::open(&temp.path, padded_width, padded_height)
        .map_err(|error| format!("无法初始化 Windows H.264 编码器（{error}）"))?;
    let mut compositor = Compositor::new(width, height);
    let mut pixels = vec![0; padded_width as usize * padded_height as usize * 3 / 2];
    let mut time = 0i64;
    loop {
        ensure_active(cancelled)?;
        let Some(frame) = reader
            .read_next_frame()
            .map_err(|error| format!("读取 GIF 帧失败（{error}）"))?
        else {
            break;
        };
        compositor.push(&raw_frame(frame));
        rgba_to_nv12(
            compositor.canvas_rgba(),
            usize::from(width),
            usize::from(height),
            padded_width as usize,
            &mut pixels,
        );
        let duration =
            i64::from(if frame.delay == 0 { 10 } else { frame.delay }) * 10 * TICKS_PER_MS;
        writer
            .write(&pixels, time, duration)
            .map_err(|error| format!("写入视频帧失败（{error}）"))?;
        time += duration;
    }
    if time == 0 {
        return Err("GIF 没有可用的画面".into());
    }
    ensure_active(cancelled)?;
    writer
        .finish()
        .map_err(|error| format!("完成 MP4 文件失败（{error}）"))?;
    temp.save(source, directory, "mp4", cancelled)
}

fn start_media() -> Result<MediaFoundation, String> {
    MediaFoundation::start().map_err(|error| format!("Windows 媒体组件不可用（{error}）"))
}

fn open_video(path: &Path) -> Result<VideoReader, String> {
    let is_mp4 = path
        .extension()
        .is_some_and(|extension| extension.eq_ignore_ascii_case("mp4"));
    if !path.is_absolute() || !is_mp4 || !path.is_file() {
        return Err("请选择本地 MP4 文件".into());
    }
    let reader = VideoReader::open(path)
        .map_err(|error| format!("无法解码视频，请选择 H.264 MP4（{error}）"))?;
    if reader.duration <= 0 {
        return Err("视频没有可用的时长".into());
    }
    Ok(reader)
}

fn validate_size(width: u32, height: u32) -> Result<(), String> {
    if width == 0
        || height == 0
        || width > u16::MAX as u32
        || height > u16::MAX as u32
        || u64::from(width) * u64::from(height) > MAX_PIXELS
    {
        return Err("画面尺寸超过转换范围".into());
    }
    Ok(())
}

fn ensure_active(cancelled: &AtomicBool) -> Result<(), String> {
    if cancelled.load(Ordering::Relaxed) {
        Err(CANCELLED.into())
    } else {
        Ok(())
    }
}

fn fit_size(width: u32, height: u32, limit: u32) -> (u32, u32) {
    let long = width.max(height);
    if limit == 0 || long <= limit {
        return (width, height);
    }
    (
        (width * limit / long).max(1),
        (height * limit / long).max(1),
    )
}

fn video_dimension(size: u16) -> u32 {
    u32::from(size).max(48).next_multiple_of(2)
}

fn rgba_to_nv12(rgba: &[u8], width: usize, height: usize, stride: usize, output: &mut [u8]) {
    let (luma, chroma) = output.split_at_mut(output.len() * 2 / 3);
    for (block_y, rows) in luma.chunks_exact_mut(stride * 2).enumerate() {
        for x in (0..stride).step_by(2) {
            let (mut u, mut v) = (0, 0);
            for dy in 0..2 {
                for dx in 0..2 {
                    let (px, py) = (x + dx, block_y * 2 + dy);
                    let (r, g, b) = if px < width && py < height {
                        let index = (py * width + px) * 4;
                        let alpha = i32::from(rgba[index + 3]);
                        let blend = |channel| {
                            (i32::from(rgba[index + channel]) * alpha + 255 * (255 - alpha) + 127)
                                / 255
                        };
                        (blend(0), blend(1), blend(2))
                    } else {
                        (255, 255, 255)
                    };
                    // BT.709 限幅
                    rows[dy * stride + px] =
                        (16 + ((47 * r + 157 * g + 16 * b + 128) >> 8)).clamp(16, 235) as u8;
                    u += -26 * r - 86 * g + 112 * b;
                    v += 112 * r - 102 * g - 10 * b;
                }
            }
            chroma[block_y * stride + x] = (128 + ((u + 512) >> 10)).clamp(16, 240) as u8;
            chroma[block_y * stride + x + 1] = (128 + ((v + 512) >> 10)).clamp(16, 240) as u8;
        }
    }
}

struct TempOutput {
    path: PathBuf,
    directory: PathBuf,
}

impl TempOutput {
    fn new(output: &Path, extension: &str) -> Result<Self, String> {
        static NEXT_ID: AtomicU64 = AtomicU64::new(0);
        fs::create_dir_all(output).map_err(|error| format!("无法创建输出目录（{error}）"))?;
        loop {
            let id = NEXT_ID.fetch_add(1, Ordering::Relaxed);
            let directory = output.join(format!(".convert-{}-{id}", std::process::id()));
            match fs::create_dir(&directory) {
                Ok(()) => {
                    return Ok(Self {
                        path: directory.join(format!("output.{extension}")),
                        directory,
                    })
                }
                Err(error) if error.kind() == ErrorKind::AlreadyExists => continue,
                Err(error) => return Err(format!("无法创建转换临时目录（{error}）")),
            }
        }
    }

    fn save(
        &self,
        source: &Path,
        directory: &Path,
        extension: &str,
        cancelled: &AtomicBool,
    ) -> Result<PathBuf, String> {
        let stem = source.file_stem().ok_or("源文件名无效")?;
        for index in 0u32.. {
            ensure_active(cancelled)?;
            let mut name = stem.to_os_string();
            if index != 0 {
                name.push(format!("_{index}"));
            }
            name.push(format!(".{extension}"));
            let path = directory.join(name);
            match move_new(&self.path, &path) {
                Ok(()) => return Ok(path),
                Err(error) if error.kind() == ErrorKind::AlreadyExists => continue,
                Err(error) => return Err(format!("无法保存转换结果（{error}）")),
            }
        }
        unreachable!()
    }
}

impl Drop for TempOutput {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.path);
        let _ = fs::remove_dir(&self.directory);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parallel_encoding_matches_sequential_output() {
        let mut batch = vec![
            (
                image::RgbaImage::from_pixel(4, 4, image::Rgba([9, 55, 210, 255])),
                0..2,
            ),
            (
                image::RgbaImage::from_pixel(4, 4, image::Rgba([180, 30, 4, 255])),
                2..3,
            ),
        ];
        let time = |number: i64| number as u64 * 1_000 / 30;
        let mut sequential = GifStream::new(Vec::new(), 4, 4).unwrap();
        for (image, frames) in &batch {
            let frame = quantize_bgra(image.as_raw(), 4, 4, true).unwrap();
            for number in frames.clone() {
                sequential.push(frame.clone(), time(number)).unwrap();
            }
        }

        let mut parallel = GifStream::new_pre_encoded(Vec::new(), 4, 4).unwrap();
        encode_gif_batch(
            &mut batch,
            (4, 4),
            &AtomicBool::new(false),
            |frame, number| parallel.push(frame, time(number)),
        )
        .unwrap();
        assert_eq!(
            parallel.finish(100).unwrap(),
            sequential.finish(100).unwrap()
        );
    }
}
