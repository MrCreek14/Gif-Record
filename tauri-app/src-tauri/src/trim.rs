//! GIF 剪辑：解码合成 + 按保留帧重编码。独立模块，不改动录制管线。
use gif::DisposalMethod;
use std::io::{Cursor, Write};
use std::path::{Path, PathBuf};
use base64::Engine;
use serde::Serialize;
use crate::palette::quantize_bgra;
use crate::recorder::GifStream;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Rect { pub left: u16, pub top: u16, pub width: u16, pub height: u16 }

#[derive(Clone, Debug)]
pub struct RawFrame {
    pub rect: Rect,
    pub delay_cs: u16,
    pub dispose: DisposalMethod,
    pub rgba: Vec<u8>, // rect.width * rect.height * 4
}

pub struct Compositor {
    width: u16,
    height: u16,
    canvas: Vec<u8>,
    restore: Option<Vec<u8>>,
    prev: Option<(Rect, DisposalMethod)>,
}

impl Compositor {
    pub fn new(width: u16, height: u16) -> Self {
        Compositor { width, height, canvas: vec![0u8; width as usize * height as usize * 4], restore: None, prev: None }
    }

    pub fn push(&mut self, frame: &RawFrame) {
        if let Some((rect, dispose)) = self.prev {
            match dispose {
                DisposalMethod::Background => clear_rect(&mut self.canvas, self.width, rect),
                DisposalMethod::Previous => {
                    if let Some(saved) = self.restore.take() {
                        self.canvas = saved;
                    }
                }
                _ => {}
            }
        }
        if frame.dispose == DisposalMethod::Previous {
            self.restore = Some(self.canvas.clone());
        }
        draw(&mut self.canvas, self.width, self.height, frame);
        self.prev = Some((frame.rect, frame.dispose));
    }

    pub fn canvas_rgba(&self) -> &[u8] {
        &self.canvas
    }

    pub fn canvas_bgra(&self) -> Vec<u8> {
        let mut out = self.canvas.clone();
        for p in out.chunks_exact_mut(4) {
            p.swap(0, 2);
        }
        out
    }
}

fn clear_rect(canvas: &mut [u8], cw: u16, rect: Rect) {
    let cw = cw as usize;
    if cw == 0 {
        return;
    }
    let rows = canvas.len() / 4 / cw;
    let x0 = (rect.left as usize).min(cw);
    let x1 = (rect.left as usize + rect.width as usize).min(cw);
    if x0 >= x1 {
        return;
    }
    for y in rect.top as usize..(rect.top as usize + rect.height as usize).min(rows) {
        let start = (y * cw + x0) * 4;
        let end = (y * cw + x1) * 4;
        canvas[start..end].fill(0);
    }
}

fn draw(canvas: &mut [u8], cw: u16, ch: u16, frame: &RawFrame) {
    let fw = frame.rect.width as usize;
    let fh = frame.rect.height as usize;
    for y in 0..fh {
        let cy = frame.rect.top as usize + y;
        if cy >= ch as usize {
            break;
        }
        for x in 0..fw {
            let cx = frame.rect.left as usize + x;
            if cx >= cw as usize {
                break;
            }
            let si = (y * fw + x) * 4;
            if frame.rgba[si + 3] == 0 {
                continue;
            }
            let di = (cy * cw as usize + cx) * 4;
            canvas[di..di + 4].copy_from_slice(&frame.rgba[si..si + 4]);
        }
    }
}

pub struct GifData { pub width: u16, pub height: u16, pub frames: Vec<TrimFrame> }

pub fn read_gif(bytes: &[u8]) -> Result<GifData, String> {
    let mut options = gif::DecodeOptions::new();
    options.set_color_output(gif::ColorOutput::Indexed);
    options.skip_frame_decoding(true);
    let mut decoder = options.read_info(bytes).map_err(|_| "无法读取该 GIF".to_string())?;
    let (width, height) = (decoder.width(), decoder.height());
    if width == 0 || height == 0 {
        return Err("GIF 画布尺寸无效".to_string());
    }
    let mut frames = Vec::new();
    let mut time_ms = 0;
    while let Some(f) = decoder.read_next_frame().map_err(|_| "GIF 帧数据损坏".to_string())? {
        frames.push(TrimFrame {
            index: frames.len() as u32,
            delay_cs: u32::from(if f.delay < 2 { 10 } else { f.delay }),
            time_ms,
        });
        time_ms += delay_ms(f.delay);
    }
    if frames.is_empty() {
        return Err("GIF 不包含任何帧".to_string());
    }
    Ok(GifData { width, height, frames })
}

/// 单帧延迟（ms）。浏览器把 <2cs 的延迟钳制为 100ms。
fn delay_ms(delay_cs: u16) -> u64 {
    if delay_cs < 2 { 100 } else { u64::from(delay_cs) * 10 }
}

struct EncodedGif { bytes: Vec<u8>, width: u16, height: u16, duration_ms: u64 }

fn encode_kept(bytes: &[u8], keep: &[u32], optimize: bool) -> Result<EncodedGif, String> {
    if keep.is_empty() {
        return Err("至少保留一帧".to_string());
    }
    let mut keep = keep.to_vec();
    keep.sort_unstable();
    keep.dedup();
    let mut options = gif::DecodeOptions::new();
    options.set_color_output(gif::ColorOutput::RGBA);
    let mut decoder = options.read_info(bytes).map_err(|_| "无法读取该 GIF".to_string())?;
    let (width, height) = (decoder.width(), decoder.height());
    let mut out: Vec<u8> = Vec::new();
    let mut compositor = Compositor::new(width, height);
    let mut previous = Vec::new();
    let mut cursor = 0usize;
    let mut ts: u64 = 0;
    {
        let mut stream = GifStream::new(&mut out, width, height)?;
        let mut index = 0;
        while let Some(frame) = decoder.read_next_frame().map_err(|_| "GIF 帧数据损坏".to_string())? {
            if cursor < keep.len() {
                let raw = raw_frame(frame);
                compositor.push(&raw);
                if keep[cursor] == index {
                    cursor += 1;
                    let bgra = compositor.canvas_bgra();
                    let encoded = encode_patch(&bgra, &previous, width, height, optimize)?;
                    stream.push(encoded, ts)?;
                    previous = bgra;
                    ts += delay_ms(raw.delay_cs);
                }
            }
            index += 1;
        }
        if cursor != keep.len() {
            return Err("保留帧序号越界".to_string());
        }
        stream.finish(ts)?;
    }
    Ok(EncodedGif { bytes: out, width, height, duration_ms: ts })
}

fn encode_patch(bgra: &[u8], previous: &[u8], width: u16, height: u16, optimize: bool) -> Result<gif::Frame<'static>, String> {
    let (mut left, mut top, mut right, mut bottom) = (0, 0, width, height);
    if !previous.is_empty() {
        (left, top, right, bottom) = (width, height, 0, 0);
        for (index, (pixel, old)) in bgra.chunks_exact(4).zip(previous.chunks_exact(4)).enumerate() {
            if pixel[..3] != old[..3] {
                let (x, y) = ((index % width as usize) as u16, (index / width as usize) as u16);
                left = left.min(x);
                top = top.min(y);
                right = right.max(x + 1);
                bottom = bottom.max(y + 1);
            }
        }
        if right == 0 {
            return Ok(gif::Frame {
                width: 1, height: 1, transparent: Some(0), dispose: DisposalMethod::Keep,
                palette: Some(vec![0, 0, 0]),
                buffer: std::borrow::Cow::Owned(vec![0]),
                ..Default::default()
            });
        }
    }
    let patch_width = right - left;
    let patch_height = bottom - top;
    let mut patch = Vec::with_capacity(patch_width as usize * patch_height as usize * 4);
    for y in top..bottom {
        let start = (y as usize * width as usize + left as usize) * 4;
        patch.extend_from_slice(&bgra[start..start + patch_width as usize * 4]);
    }
    let mut frame = quantize_bgra(&patch, patch_width as u32, patch_height as u32, optimize)?;
    frame.left = left;
    frame.top = top;
    Ok(frame)
}

pub(crate) fn raw_frame(frame: &gif::Frame<'_>) -> RawFrame {
    RawFrame {
        rect: Rect { left: frame.left, top: frame.top, width: frame.width, height: frame.height },
        delay_cs: frame.delay,
        dispose: frame.dispose,
        rgba: frame.buffer.to_vec(),
    }
}

#[cfg(test)]
pub struct Filmstrip { pub png: Vec<u8>, pub tile_width: u32, pub tile_height: u32, pub cols: u32 }

pub(crate) fn filmstrip_tile(width: u32, height: u32, count: u32) -> (u32, u32) {
    let width = width.max(1);
    let height = height.max(1);
    let mut tile_width = 128u32.min(width);
    let mut tile_height = ((u64::from(tile_width) * u64::from(height)) / u64::from(width)).max(1) as u32;
    while u64::from(count) * u64::from(tile_width) * u64::from(tile_height) > 8_000_000 && tile_width > 1 {
        tile_width = (tile_width * 3 / 4).max(1);
        tile_height = ((u64::from(tile_width) * u64::from(height)) / u64::from(width)).max(1) as u32;
    }
    (tile_width, tile_height)
}

#[cfg(test)]
pub fn build_filmstrip(bytes: &[u8], gif: &GifData) -> Result<Filmstrip, String> {
    let count = gif.frames.len().max(1) as u32;
    let width = u32::from(gif.width).max(1);
    let height = u32::from(gif.height).max(1);
    let (tile_width, tile_height) = filmstrip_tile(width, height, count);
    let cols = (count as f64).sqrt().ceil().max(1.0) as u32;
    let rows = count.div_ceil(cols);
    let mut sheet = image::RgbaImage::new(cols * tile_width, rows * tile_height);
    let mut compositor = Compositor::new(gif.width, gif.height);
    let mut options = gif::DecodeOptions::new();
    options.set_color_output(gif::ColorOutput::RGBA);
    let mut decoder = options.read_info(bytes).map_err(|_| "无法读取该 GIF".to_string())?;
    let mut i = 0;
    while let Some(frame) = decoder.read_next_frame().map_err(|_| "GIF 帧数据损坏".to_string())? {
        compositor.push(&raw_frame(frame));
        let canvas = image::RgbaImage::from_raw(width, height, compositor.canvas_rgba().to_vec())
            .ok_or("GIF 画布尺寸无效")?;
        let tile = image::imageops::resize(&canvas, tile_width, tile_height, image::imageops::FilterType::Triangle);
        let (cx, cy) = ((i as u32) % cols, (i as u32) / cols);
        image::imageops::overlay(&mut sheet, &tile, i64::from(cx * tile_width), i64::from(cy * tile_height));
        i += 1;
    }
    let mut png = Cursor::new(Vec::new());
    image::DynamicImage::ImageRgba8(sheet)
        .write_to(&mut png, image::ImageFormat::Png)
        .map_err(|e| format!("生成胶片失败 {e}"))?;
    Ok(Filmstrip { png: png.into_inner(), tile_width, tile_height, cols })
}

pub fn trimmed_file_name(stem: &str, index: usize) -> String {
    if index == 0 { format!("{stem}-剪辑.gif") } else { format!("{stem}-剪辑_{index}.gif") }
}

pub fn write_trimmed(dir: &Path, stem: &str, bytes: &[u8]) -> Result<PathBuf, String> {
    for index in 0..10_000usize {
        let name = trimmed_file_name(stem, index);
        let target = dir.join(&name);
        match std::fs::OpenOptions::new().write(true).create_new(true).open(&target) {
            Ok(mut file) => {
                if let Err(e) = file.write_all(bytes) {
                    let _ = std::fs::remove_file(&target);
                    return Err(format!("写入剪辑文件失败 {e}"));
                }
                return Ok(target);
            }
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(e) => return Err(format!("写入剪辑文件失败 {e}")),
        }
    }
    Err("剪辑文件名冲突过多".to_string())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TrimFrame { pub index: u32, pub delay_cs: u32, pub time_ms: u64 }

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TrimSession {
    pub id: String, pub name: String, pub width: u32, pub height: u32, pub frame_count: u32,
    pub frames: Vec<TrimFrame>, pub first_frame: String,
    pub tile_width: u32, pub tile_height: u32,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TrimPreview { pub data_url: String, pub width: u32, pub height: u32, pub duration_ms: u64, pub bytes: u64 }

pub fn stem_of(name: &str) -> String {
    if name.len() >= 4 && name.to_lowercase().ends_with(".gif") {
        name[..name.len() - 4].to_string()
    } else {
        name.to_string()
    }
}

pub fn sanitize_name(input: &str) -> String {
    let clean: String = input.chars().filter(|c| !"\\/:*?\"<>|".contains(*c)).collect();
    clean.trim().chars().take(80).collect()
}

/// 解析另存文件名主干；非法或空白则回退到原文件名主干。
pub fn resolve_stem(name: Option<&str>, fallback: &str) -> String {
    name.map(sanitize_name)
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| stem_of(fallback))
}

pub fn session_from_bytes(id: &str, name: &str, bytes: &[u8]) -> Result<TrimSession, String> {
    let gif = read_gif(bytes)?;
    let (tile_width, tile_height) = filmstrip_tile(u32::from(gif.width), u32::from(gif.height), gif.frames.len() as u32);
    let first_frame = frame_png(bytes, 0)?;
    Ok(TrimSession {
        id: id.to_string(),
        name: name.to_string(),
        width: u32::from(gif.width),
        height: u32::from(gif.height),
        frame_count: gif.frames.len() as u32,
        frames: gif.frames,
        first_frame,
        tile_width,
        tile_height,
    })
}

pub fn preview_from_bytes(bytes: &[u8], keep: &[u32]) -> Result<TrimPreview, String> {
    let out = encode_kept(bytes, keep, false)?;
    Ok(TrimPreview {
        data_url: format!("data:image/gif;base64,{}", base64::engine::general_purpose::STANDARD.encode(&out.bytes)),
        width: u32::from(out.width),
        height: u32::from(out.height),
        duration_ms: out.duration_ms,
        bytes: out.bytes.len() as u64,
    })
}

pub fn export_from_bytes(bytes: &[u8], keep: &[u32], dir: &Path, stem: &str) -> Result<(PathBuf, u64), String> {
    let out = encode_kept(bytes, keep, false)?;
    let path = write_trimmed(dir, stem, &out.bytes)?;
    Ok((path, out.duration_ms))
}

/// 覆盖剪辑文件
pub fn overwrite_from_bytes(bytes: &[u8], keep: &[u32], target: &Path) -> Result<u64, String> {
    let out = encode_kept(bytes, keep, false)?;
    let name = target.file_name().ok_or("文件路径无效")?.to_string_lossy();
    let temporary = target.with_file_name(format!(".{name}.trim-{}-{}.tmp", std::process::id(), chrono::Utc::now().timestamp_micros()));
    let mut file = std::fs::OpenOptions::new().write(true).create_new(true).open(&temporary)
        .map_err(|e| format!("写入剪辑文件失败 {e}"))?;
    let result = (|| {
        file.write_all(&out.bytes).and_then(|_| file.sync_all()).map_err(|e| format!("写入剪辑文件失败 {e}"))?;
        drop(file);
        std::fs::rename(&temporary, target).map_err(|e| format!("覆盖保存失败 {e}"))
    })();
    if result.is_err() { let _ = std::fs::remove_file(&temporary); }
    result?;
    Ok(out.duration_ms)
}

/// 第 index 帧合成后的完整画面，PNG data URL。O(index)，不缓冲全部帧。
pub fn frame_png(bytes: &[u8], index: usize) -> Result<String, String> {
    let mut options = gif::DecodeOptions::new();
    options.set_color_output(gif::ColorOutput::RGBA);
    let mut decoder = options.read_info(bytes).map_err(|_| "无法读取该 GIF".to_string())?;
    let width = decoder.width();
    let height = decoder.height();
    let mut compositor = Compositor::new(width, height);
    let mut seen = 0usize;
    let mut found = false;
    while let Some(f) = decoder.read_next_frame().map_err(|_| "GIF 帧数据损坏".to_string())? {
        compositor.push(&raw_frame(f));
        if seen == index {
            found = true;
            break;
        }
        seen += 1;
    }
    if !found {
        return Err("帧序号越界".to_string());
    }
    let image = image::RgbaImage::from_raw(u32::from(width), u32::from(height), compositor.canvas_rgba().to_vec())
        .ok_or("GIF 画布尺寸无效")?;
    let mut png = Cursor::new(Vec::new());
    image::DynamicImage::ImageRgba8(image)
        .write_to(&mut png, image::ImageFormat::Png)
        .map_err(|e| format!("生成帧图像失败 {e}"))?;
    Ok(format!("data:image/png;base64,{}", base64::engine::general_purpose::STANDARD.encode(png.into_inner())))
}

#[cfg(test)]
mod tests {
    use super::*;
    use gif::DisposalMethod;

    struct Fixture { width: u16, height: u16, frames: Vec<RawFrame> }

    fn fixture_bytes(gif: &Fixture) -> Vec<u8> {
        let mut encoder = gif::Encoder::new(Vec::new(), gif.width, gif.height, &[]).unwrap();
        for raw in &gif.frames {
            let mut rgba = raw.rgba.clone();
            let mut frame = gif::Frame::from_rgba_speed(raw.rect.width, raw.rect.height, &mut rgba, 10);
            frame.left = raw.rect.left;
            frame.top = raw.rect.top;
            frame.delay = raw.delay_cs;
            frame.dispose = raw.dispose;
            encoder.write_frame(&frame).unwrap();
        }
        encoder.into_inner().unwrap()
    }

    fn timing_fixture(delays: &[u16]) -> Fixture {
        Fixture {
            width: 1, height: 1,
            frames: delays.iter().map(|&delay_cs| RawFrame {
                rect: Rect { left: 0, top: 0, width: 1, height: 1 },
                delay_cs, dispose: DisposalMethod::Keep, rgba: vec![0, 0, 0, 255],
            }).collect(),
        }
    }

    fn frame(left: u16, top: u16, w: u16, h: u16, dispose: DisposalMethod, rgba: Vec<u8>) -> RawFrame {
        RawFrame { rect: Rect { left, top, width: w, height: h }, delay_cs: 10, dispose, rgba }
    }
    fn px(canvas: &[u8], w: u16, x: u16, y: u16) -> [u8; 4] {
        let i = (y as usize * w as usize + x as usize) * 4;
        canvas[i..i + 4].try_into().unwrap()
    }

    #[test]
    fn keep_disposal_accumulates_and_alpha_does_not_overwrite() {
        let mut c = Compositor::new(2, 1);
        c.push(&frame(0, 0, 2, 1, DisposalMethod::Keep, vec![10, 20, 30, 255, 40, 50, 60, 255]));
        c.push(&frame(0, 0, 2, 1, DisposalMethod::Keep, vec![200, 0, 0, 255, 0, 0, 0, 0]));
        assert_eq!(px(c.canvas_rgba(), 2, 0, 0), [200, 0, 0, 255]);
        assert_eq!(px(c.canvas_rgba(), 2, 1, 0), [40, 50, 60, 255]);
    }

    #[test]
    fn background_disposal_clears_previous_rect() {
        let mut c = Compositor::new(2, 1);
        c.push(&frame(0, 0, 2, 1, DisposalMethod::Background, vec![10, 20, 30, 255, 40, 50, 60, 255]));
        c.push(&frame(0, 0, 1, 1, DisposalMethod::Keep, vec![9, 9, 9, 255]));
        assert_eq!(px(c.canvas_rgba(), 2, 0, 0), [9, 9, 9, 255]);
        assert_eq!(px(c.canvas_rgba(), 2, 1, 0), [0, 0, 0, 0]);
    }

    #[test]
    fn background_disposal_clips_horizontally_without_wrapping_next_row() {
        let mut c = Compositor::new(2, 2);
        c.push(&frame(0, 0, 2, 2, DisposalMethod::Keep, vec![
            1, 2, 3, 255, 4, 5, 6, 255,
            7, 8, 9, 255, 10, 11, 12, 255,
        ]));
        c.push(&frame(1, 0, 2, 1, DisposalMethod::Background, vec![
            20, 20, 20, 255, 30, 30, 30, 255,
        ]));
        c.push(&frame(0, 0, 1, 1, DisposalMethod::Keep, vec![0, 0, 0, 0]));
        assert_eq!(px(c.canvas_rgba(), 2, 1, 0), [0, 0, 0, 0]);
        assert_eq!(px(c.canvas_rgba(), 2, 0, 1), [7, 8, 9, 255]);
    }

    #[test]
    fn read_gif_rejects_zero_dimension_canvas() {
        let mut bytes = b"GIF89a\x00\x00\x01\x00\x00\x00\x00;".to_vec();
        assert!(read_gif(&bytes).is_err());
        bytes[6] = 1;
        bytes[8] = 0;
        assert!(read_gif(&bytes).is_err());
        assert_eq!(filmstrip_tile(0, 10, 1), (1, 10));
    }

    #[test]
    fn previous_disposal_restores_snapshot() {
        let mut c = Compositor::new(1, 1);
        c.push(&frame(0, 0, 1, 1, DisposalMethod::Keep, vec![1, 2, 3, 255]));
        c.push(&frame(0, 0, 1, 1, DisposalMethod::Previous, vec![7, 7, 7, 255]));
        c.push(&frame(0, 0, 1, 1, DisposalMethod::Keep, vec![0, 0, 0, 0]));
        assert_eq!(px(c.canvas_rgba(), 1, 0, 0), [1, 2, 3, 255]);
    }

    #[test]
    fn canvas_bgra_swaps_red_and_blue() {
        let mut c = Compositor::new(1, 1);
        c.push(&frame(0, 0, 1, 1, DisposalMethod::Keep, vec![10, 20, 30, 255]));
        assert_eq!(c.canvas_bgra(), vec![30, 20, 10, 255]);
    }

    #[test]
    fn read_gif_round_trips_our_own_encoder() {
        use crate::recorder::GifStream;
        let mut s = GifStream::new(Vec::new(), 2, 1).unwrap();
        s.push(crate::palette::quantize_bgra(&[10, 20, 30, 0, 40, 50, 60, 0], 2, 1, false).unwrap(), 0).unwrap();
        s.push(crate::palette::quantize_bgra(&[90, 80, 70, 0, 40, 50, 60, 0], 2, 1, false).unwrap(), 70).unwrap();
        let bytes = s.finish(140).unwrap();
        let gif = read_gif(&bytes).unwrap();
        assert_eq!((gif.width, gif.height), (2, 1));
        assert_eq!(gif.frames.len(), 2);
    }

    #[test]
    fn read_gif_rejects_garbage() {
        assert!(read_gif(b"not a gif").is_err());
    }

    #[test]
    fn frame_time_ms_treats_zero_delay_as_100ms() {
        let gif = read_gif(&fixture_bytes(&timing_fixture(&[3, 0, 5]))).unwrap();
        assert_eq!(gif.frames.iter().map(|frame| frame.time_ms).collect::<Vec<_>>(), vec![0, 30, 130]);
    }

    fn sample_gif() -> Fixture {
        let mk = |left: u16, top: u16, w: u16, h: u16, rgba: Vec<u8>, d: u16| RawFrame {
            rect: Rect { left, top, width: w, height: h },
            delay_cs: d,
            dispose: DisposalMethod::Keep,
            rgba,
        };
        Fixture {
            width: 4,
            height: 1,
            frames: vec![
                mk(0, 0, 4, 1, vec![10, 20, 30, 255, 10, 20, 30, 255, 10, 20, 30, 255, 10, 20, 30, 255], 7),
                mk(0, 0, 1, 1, vec![200, 0, 0, 255], 7),
                mk(2, 0, 1, 1, vec![0, 200, 0, 255], 7),
            ],
        }
    }

    fn decode_rgba(bytes: &[u8]) -> Vec<Vec<[u8; 4]>> {
        let mut o = gif::DecodeOptions::new();
        o.set_color_output(gif::ColorOutput::RGBA);
        let mut d = o.read_info(bytes).unwrap();
        let (dw, dh) = (d.width() as usize, d.height() as usize);
        let mut out = Vec::new();
        let mut canvas = vec![[0u8; 4]; dw * dh];
        while let Some(f) = d.read_next_frame().unwrap() {
            for y in 0..f.height as usize {
                for x in 0..f.width as usize {
                    let i = (y * f.width as usize + x) * 4;
                    if f.buffer[i + 3] != 0 {
                        canvas[(f.top as usize + y) * dw + f.left as usize + x] = f.buffer[i..i + 4].try_into().unwrap();
                    }
                }
            }
            out.push(canvas.clone());
        }
        out
    }

    #[test]
    fn delete_tail_keeps_pixels_and_duration() {
        let gif = sample_gif();
        let out = encode_kept(&fixture_bytes(&gif), &[0, 1], false).unwrap();
        let frames = decode_rgba(&out.bytes);
        assert_eq!(frames.len(), 2);
        assert_eq!(frames[1][0], [200, 0, 0, 255]);
        assert_eq!(out.duration_ms, 140);
    }

    #[test]
    fn delete_middle_recomposes_correctly() {
        let gif = sample_gif();
        let out = encode_kept(&fixture_bytes(&gif), &[0, 2], false).unwrap();
        let frames = decode_rgba(&out.bytes);
        assert_eq!(frames.len(), 2);
        assert_eq!(frames[1][0], [200, 0, 0, 255]); // 被删帧的改动已并入后续帧的完整画面
        assert_eq!(frames[1][2], [0, 200, 0, 255]);
    }

    #[test]
    fn delete_middle_preserves_white_after_nearby_green() {
        let bytes = fixture_bytes(&Fixture {
            width: 2, height: 1,
            frames: vec![
                frame(0, 0, 2, 1, DisposalMethod::Keep, vec![240, 255, 240, 255, 0, 0, 0, 255]),
                frame(0, 0, 1, 1, DisposalMethod::Keep, vec![255, 255, 255, 255]),
                frame(0, 0, 1, 1, DisposalMethod::Keep, vec![255, 255, 255, 255]),
            ],
        });
        let source = decode_rgba(&bytes);
        let out = encode_kept(&bytes, &[0, 2], false).unwrap();
        let result = decode_rgba(&out.bytes);
        assert_eq!(result[0], source[0]);
        assert_eq!(result[1], source[2]);
        assert_eq!(result[1][0], [255, 255, 255, 255]);
    }

    #[test]
    fn trim_preserves_all_256_source_colors() {
        let palette: Vec<u8> = (0..=255u8).flat_map(|v| [v, 255, v]).collect();
        let mut encoder = gif::Encoder::new(Vec::new(), 256, 1, &palette).unwrap();
        encoder.write_frame(&gif::Frame {
            width: 256, height: 1, delay: 10,
            buffer: std::borrow::Cow::Owned((0..=255u8).collect()),
            ..Default::default()
        }).unwrap();
        let bytes = encoder.into_inner().unwrap();
        let out = encode_kept(&bytes, &[0], false).unwrap();
        assert_eq!(decode_rgba(&out.bytes), decode_rgba(&bytes));
    }

    #[test]
    fn trim_keeps_static_colors_outside_offset_patch() {
        let palette: Vec<u8> = (0..=255u8).flat_map(|v| [v, 0, 0]).collect();
        let mut encoder = gif::Encoder::new(Vec::new(), 16, 17, &palette).unwrap();
        encoder.write_frame(&gif::Frame {
            width: 16, height: 17, delay: 10, dispose: DisposalMethod::Keep,
            buffer: std::borrow::Cow::Owned((0..272).map(|v| (v % 256) as u8).collect()),
            ..Default::default()
        }).unwrap();
        let mut patch = gif::Frame {
            left: 0, top: 16, width: 16, height: 1, delay: 10, dispose: DisposalMethod::Keep,
            palette: Some((0..16u8).flat_map(|v| [0, v, 255]).collect()),
            buffer: std::borrow::Cow::Owned((0..16).collect()),
            ..Default::default()
        };
        encoder.write_frame(&patch).unwrap();
        patch.left = 5;
        patch.top = 3;
        patch.width = 2;
        patch.height = 2;
        patch.palette = Some(vec![240, 255, 240, 0, 0, 0]);
        patch.buffer = std::borrow::Cow::Owned(vec![0, 1, 1, 0]);
        encoder.write_frame(&patch).unwrap();
        patch.palette = Some(vec![255, 255, 255, 0, 0, 0]);
        encoder.write_frame(&patch).unwrap();
        encoder.write_frame(&patch).unwrap();
        let bytes = encoder.into_inner().unwrap();
        let source = decode_rgba(&bytes);
        let out = encode_kept(&bytes, &[0, 1, 3, 4], false).unwrap();
        assert_eq!(decode_rgba(&out.bytes), vec![source[0].clone(), source[1].clone(), source[3].clone(), source[4].clone()]);
    }

    #[test]
    fn delete_head_makes_first_frame_complete() {
        let gif = sample_gif();
        let out = encode_kept(&fixture_bytes(&gif), &[2], false).unwrap();
        let frames = decode_rgba(&out.bytes);
        assert_eq!(frames.len(), 1);
        assert_eq!(frames[0][0], [200, 0, 0, 255]);
        assert_eq!(frames[0][2], [0, 200, 0, 255]);
    }

    #[test]
    fn empty_keep_is_rejected() {
        assert!(encode_kept(&fixture_bytes(&sample_gif()), &[], false).is_err());
    }

    #[test]
    fn filmstrip_grid_dimensions_and_pixel_cap() {
        let bytes = fixture_bytes(&sample_gif());
        let gif = read_gif(&bytes).unwrap();
        let strip = build_filmstrip(&bytes, &gif).unwrap();
        assert_eq!(strip.cols, 2);
        assert!(strip.tile_width <= 128);
        let img = image::load_from_memory(&strip.png).unwrap().to_rgba8();
        assert_eq!(img.width(), strip.cols * strip.tile_width);
        assert_eq!(img.height(), (gif.frames.len() as u32).div_ceil(strip.cols) * strip.tile_height);
        assert!(img.width() as u64 * img.height() as u64 <= 8_000_000);
    }

    #[test]
    fn filmstrip_downscales_for_huge_gif() {
        let mk = |_i: usize| RawFrame { rect: Rect { left: 0, top: 0, width: 100, height: 100 }, delay_cs: 5, dispose: DisposalMethod::Keep, rgba: vec![0u8; 100 * 100 * 4] };
        let bytes = fixture_bytes(&Fixture { width: 100, height: 100, frames: (0..900).map(mk).collect() });
        let gif = read_gif(&bytes).unwrap();
        let strip = build_filmstrip(&bytes, &gif).unwrap();
        let img = image::load_from_memory(&strip.png).unwrap().to_rgba8();
        assert!(img.width() as u64 * img.height() as u64 <= 8_000_000);
        assert!(strip.tile_width < 128);
    }

    #[test]
    fn naming_avoids_collision_and_never_overwrites() {
        let dir = std::env::temp_dir().join(format!("lightgif-trim-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let a = write_trimmed(&dir, "demo", b"first").unwrap();
        let b = write_trimmed(&dir, "demo", b"second").unwrap();
        assert_ne!(a, b);
        assert_eq!(std::fs::read(&a).unwrap(), b"first");
        assert_eq!(std::fs::read(&b).unwrap(), b"second");
        assert!(a.file_name().unwrap().to_string_lossy().ends_with("-剪辑.gif"));
        assert!(b.file_name().unwrap().to_string_lossy().contains("-剪辑_1.gif"));
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn trim_types_serialize_camel_case() {
        let session = TrimSession {
            id: "x".into(), name: "a.gif".into(), width: 2, height: 1, frame_count: 2,
            frames: vec![TrimFrame { index: 0, delay_cs: 10, time_ms: 0 }],
            first_frame: "data:image/png;base64,".into(), tile_width: 2, tile_height: 1,
        };
        let value = serde_json::to_value(&session).unwrap();
        assert!(value.get("frameCount").is_some());
        assert!(value.get("tileWidth").is_some());
        assert!(value["frames"][0].get("delayCs").is_some());
        assert!(value.get("firstFrame").is_some());
        assert!(value.get("filmstrip").is_none());
    }

    #[test]
    fn frame_time_ms_clamps_sub_2cs_like_browsers() {
        let gif = read_gif(&fixture_bytes(&timing_fixture(&[1, 0, 2]))).unwrap();
        assert_eq!(gif.frames.iter().map(|frame| frame.time_ms).collect::<Vec<_>>(), vec![0, 100, 200]);
        assert_eq!(gif.frames.iter().map(|frame| frame.delay_cs).collect::<Vec<_>>(), vec![10, 10, 2]);
    }

    #[test]
    fn kept_duration_clamps_sub_2cs() {
        let out = encode_kept(&fixture_bytes(&timing_fixture(&[1, 2])), &[0, 1], false).unwrap();
        assert_eq!(out.duration_ms, 120);
    }

    #[test]
    fn streaming_keep_normalizes_indices_and_checks_bounds() {
        let bytes = fixture_bytes(&sample_gif());
        let out = encode_kept(&bytes, &[2, 0, 2], false).unwrap();
        assert_eq!(decode_rgba(&out.bytes).len(), 2);
        assert_eq!(out.duration_ms, 140);
        assert!(encode_kept(&bytes, &[0, 3], false).is_err());
    }

    #[test]
    fn streaming_applies_disposal_of_removed_frames() {
        let bytes = fixture_bytes(&Fixture {
            width: 2, height: 1,
            frames: vec![
                frame(0, 0, 2, 1, DisposalMethod::Keep, vec![10, 20, 30, 255, 40, 50, 60, 255]),
                frame(0, 0, 1, 1, DisposalMethod::Previous, vec![200, 0, 0, 255]),
                frame(1, 0, 1, 1, DisposalMethod::Keep, vec![0, 200, 0, 255]),
            ],
        });
        let out = encode_kept(&bytes, &[2], false).unwrap();
        assert_eq!(decode_rgba(&out.bytes)[0], vec![[10, 20, 30, 255], [0, 200, 0, 255]]);
        let gif = read_gif(&bytes).unwrap();
        let strip = build_filmstrip(&bytes, &gif).unwrap();
        let image = image::load_from_memory(&strip.png).unwrap().to_rgba8();
        assert_eq!(image.get_pixel(0, 1).0, [10, 20, 30, 255]);
    }

    #[test]
    fn preview_and_export_match_pixels_and_duration() {
        let bytes = fixture_bytes(&sample_gif());
        let preview = preview_from_bytes(&bytes, &[0, 2]).unwrap();
        let preview_bytes = base64::engine::general_purpose::STANDARD.decode(preview.data_url.trim_start_matches("data:image/gif;base64,")).unwrap();
        let dir = std::env::temp_dir().join(format!("lightgif-trim-export-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let (path, duration) = export_from_bytes(&bytes, &[0, 2], &dir, "sample").unwrap();
        assert_eq!(duration, preview.duration_ms);
        assert_eq!(std::fs::read(&path).unwrap(), preview_bytes);
        std::fs::remove_file(path).unwrap();
        std::fs::remove_dir(dir).unwrap();
    }

    #[test]
    fn overwrite_matches_preview_and_refreshes_history() {
        let bytes = fixture_bytes(&sample_gif());
        let dir = std::env::temp_dir().join(format!("lightgif-trim-overwrite-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("original.gif");
        std::fs::write(&path, &bytes).unwrap();
        let mut history = crate::history::HistoryStore::load(dir.join("history.json"), &dir.join("missing"));
        history.add(&path, 999).unwrap();
        let id = history.entries[0].id.clone();
        let duration = overwrite_from_bytes(&bytes, &[0, 2], &path).unwrap();
        let actual = std::fs::read(&path).unwrap();
        let preview = preview_from_bytes(&bytes, &[0, 2]).unwrap();
        assert_eq!(duration, preview.duration_ms);
        assert_eq!(decode_rgba(&actual), decode_rgba(&encode_kept(&bytes, &[0, 2], false).unwrap().bytes));
        assert_eq!(read_gif(&actual).unwrap().frames.len(), 2);
        history.add(&path, duration).unwrap();
        assert_eq!(history.entries.len(), 1);
        assert_eq!(history.entries[0].id, id);
        assert_eq!(history.entries[0].bytes, actual.len() as u64);
        assert_eq!(history.entries[0].duration_ms, duration);
        assert_eq!(std::fs::read_dir(&dir).unwrap().count(), 2);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn overwrite_failure_preserves_original() {
        let bytes = fixture_bytes(&sample_gif());
        let dir = std::env::temp_dir().join(format!("lightgif-trim-overwrite-failure-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("original.gif");
        std::fs::write(&path, &bytes).unwrap();
        assert!(overwrite_from_bytes(&bytes, &[], &path).is_err());
        assert_eq!(std::fs::read(&path).unwrap(), bytes);
        assert!(overwrite_from_bytes(b"invalid", &[0], &path).is_err());
        assert_eq!(std::fs::read(&path).unwrap(), bytes);
        #[cfg(windows)] {
            use std::os::windows::fs::OpenOptionsExt;
            let locked = std::fs::OpenOptions::new().read(true).share_mode(0).open(&path).unwrap();
            assert!(overwrite_from_bytes(&bytes, &[0], &path).is_err());
            assert_eq!(std::fs::read_dir(&dir).unwrap().count(), 1);
            drop(locked);
            assert_eq!(std::fs::read(&path).unwrap(), bytes);
        }
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    #[ignore = "1080p memory benchmark"]
    fn streaming_full_canvas_memory_benchmark() {
        let mut encoder = gif::Encoder::new(Vec::new(), 1920, 1080, &[10, 20, 30, 200, 0, 0]).unwrap();
        let mut frame = gif::Frame {
            width: 1920, height: 1080, delay: 2, dispose: DisposalMethod::Keep,
            buffer: std::borrow::Cow::Owned(vec![0; 1920 * 1080]),
            ..gif::Frame::default()
        };
        for index in 0..120 {
            frame.buffer.to_mut().fill((index % 2) as u8);
            encoder.write_frame(&frame).unwrap();
        }
        drop(frame);
        let bytes = encoder.into_inner().unwrap();
        let session = session_from_bytes("memory", "memory.gif", &bytes).unwrap();
        assert_eq!(session.frame_count, 120);
        assert_eq!(session.frames.last().unwrap().time_ms, 2380);
        drop(session);
        crate::trim_thumbnails::stream_thumbnails(&bytes, &(0..120).collect::<Vec<_>>(), &std::sync::atomic::AtomicBool::new(false), |_| Ok(())).unwrap();
        let preview = preview_from_bytes(&bytes, &[0, 59, 119]).unwrap();
        assert_eq!((preview.width, preview.height, preview.duration_ms), (1920, 1080, 60));
        let output = base64::engine::general_purpose::STANDARD.decode(preview.data_url.trim_start_matches("data:image/gif;base64,")).unwrap();
        assert_eq!(read_gif(&output).unwrap().frames.len(), 3);
    }

    #[test]
    fn filmstrip_tile_cap_covers_narrow_canvas() {
        // 正例：离谱的窄画布也必须压到 8MP 以内
        let (tw, th) = filmstrip_tile(8, 8, 130_000);
        assert!(u64::from(130_000u32) * u64::from(tw) * u64::from(th) <= 8_000_000);
        // 常规画布同样受限
        let (tw2, th2) = filmstrip_tile(960, 540, 900);
        assert!(u64::from(900u32) * u64::from(tw2) * u64::from(th2) <= 8_000_000);
        assert!(tw2 < 128);
    }

    #[test]
    fn stem_strips_any_gif_case() {
        assert_eq!(stem_of("a.GIF"), "a");
        assert_eq!(stem_of("a.Gif"), "a");
        assert_eq!(stem_of("a.gif"), "a");
        assert_eq!(stem_of("a"), "a");
    }

    #[test]
    fn resolve_stem_falls_back_when_blank_or_illegal() {
        assert_eq!(resolve_stem(Some("///"), "orig.gif"), "orig");
        assert_eq!(resolve_stem(Some("   "), "orig.gif"), "orig");
        assert_eq!(resolve_stem(Some("ok"), "orig.gif"), "ok");
        assert_eq!(resolve_stem(None, "orig.Gif"), "orig");
    }

    #[test]
    fn frame_png_returns_composite_at_index() {
        use crate::recorder::GifStream;
        let mut s = GifStream::new(Vec::new(), 2, 1).unwrap();
        s.push(crate::palette::quantize_bgra(&[10, 20, 30, 0, 40, 50, 60, 0], 2, 1, false).unwrap(), 0).unwrap();
        s.push(crate::palette::quantize_bgra(&[200, 0, 0, 0, 40, 50, 60, 0], 2, 1, false).unwrap(), 70).unwrap();
        let bytes = s.finish(140).unwrap();
        let png = frame_png(&bytes, 1).unwrap();
        assert!(png.starts_with("data:image/png;base64,"));
        let raw = base64::engine::general_purpose::STANDARD.decode(png.trim_start_matches("data:image/png;base64,")).unwrap();
        let img = image::load_from_memory(&raw).unwrap().to_rgba8();
        assert_eq!((img.width(), img.height()), (2, 1));
        assert!(frame_png(&bytes, 9).is_err());
    }
}
