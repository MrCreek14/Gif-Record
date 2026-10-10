use std::io::Cursor;
use std::collections::HashMap;
use std::sync::{Arc, Mutex, atomic::{AtomicBool, Ordering}};
use base64::Engine;
use serde::Serialize;
use crate::trim::{Compositor, RawFrame, Rect, filmstrip_tile, read_gif};

pub const BATCH_SIZE: u32 = 32;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TrimBatch {
    pub indices: Vec<u32>,
    pub cols: u32,
    pub data_url: String,
}

#[derive(Serialize)]
#[serde(untagged)]
pub enum TrimEvent { Batch(TrimBatch), Failed { error: String } }

#[derive(Default)]
pub struct ThumbnailJobs(Mutex<HashMap<String, Arc<AtomicBool>>>);

impl ThumbnailJobs {
    pub fn start(&self, id: String) -> Arc<AtomicBool> {
        let mut job = self.0.lock().unwrap();
        let cancelled = Arc::new(AtomicBool::new(false));
        if let Some(previous) = job.insert(id, cancelled.clone()) { previous.store(true, Ordering::Relaxed); }
        cancelled
    }

    pub fn cancel(&self, id: &str) {
        let mut job = self.0.lock().unwrap();
        if let Some(cancelled) = job.remove(id) { cancelled.store(true, Ordering::Relaxed); }
    }
}

pub fn stream_thumbnails(bytes: &[u8], indices: &[u32], cancelled: &AtomicBool, mut emit: impl FnMut(TrimBatch) -> Result<(), String>) -> Result<(), String> {
    if cancelled.load(Ordering::Relaxed) || indices.is_empty() { return Ok(()); }
    let gif = read_gif(bytes)?;
    let count = gif.frames.len() as u32;
    if indices.windows(2).any(|pair| pair[0] >= pair[1]) || indices.last().is_some_and(|index| *index >= count) {
        return Err("缩略图帧序号无效".into());
    }
    let (width, height) = (u32::from(gif.width), u32::from(gif.height));
    let (tw, th) = filmstrip_tile(width, height, count);
    let requested = indices.len() as u32;
    let cols = requested.min(8);
    let mut sheet = image::RgbaImage::new(cols * tw, requested.min(BATCH_SIZE).div_ceil(cols) * th);
    let mut compositor = Compositor::new(gif.width, gif.height);
    let mut options = gif::DecodeOptions::new();
    options.set_color_output(gif::ColorOutput::RGBA);
    let mut decoder = options.read_info(bytes).map_err(|_| "无法读取该 GIF".to_string())?;
    let mut index = 0;
    let mut sampled = 0;
    while !cancelled.load(Ordering::Relaxed) {
        let Some(frame) = decoder.read_next_frame().map_err(|_| "GIF 帧数据损坏".to_string())? else { break; };
        compositor.push(&RawFrame {
            rect: Rect { left: frame.left, top: frame.top, width: frame.width, height: frame.height },
            delay_cs: frame.delay, dispose: frame.dispose, rgba: frame.buffer.to_vec(),
        });
        if index != indices[sampled as usize] { index += 1; continue; }
        let canvas = image::ImageBuffer::<image::Rgba<u8>, _>::from_raw(width, height, compositor.canvas_rgba())
            .ok_or("GIF 画布尺寸无效")?;
        let tile = image::imageops::resize(&canvas, tw, th, image::imageops::FilterType::Nearest);
        let offset = sampled % BATCH_SIZE;
        image::imageops::overlay(&mut sheet, &tile, i64::from(offset % cols * tw), i64::from(offset / cols * th));
        index += 1;
        sampled += 1;
        if sampled % BATCH_SIZE == 0 || sampled == requested {
            if cancelled.load(Ordering::Relaxed) { return Ok(()); }
            let batch_count = offset + 1;
            let mut png = Cursor::new(Vec::new());
            image::DynamicImage::ImageRgba8(sheet).write_to(&mut png, image::ImageFormat::Png)
                .map_err(|e| format!("生成胶片失败 {e}"))?;
            emit(TrimBatch {
                indices: indices[(sampled - batch_count) as usize..sampled as usize].to_vec(), cols,
                data_url: format!("data:image/png;base64,{}", base64::engine::general_purpose::STANDARD.encode(png.into_inner())),
            })?;
            if sampled < requested {
                sheet = image::RgbaImage::new(cols * tw, (requested - sampled).min(BATCH_SIZE).div_ceil(cols) * th);
            } else { break; }
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use gif::DisposalMethod;

    fn fixture() -> Vec<u8> {
        let mut encoder = gif::Encoder::new(Vec::new(), 2, 1, &[10, 20, 30, 200, 0, 0, 0, 200, 0]).unwrap();
        for index in 0..66 {
            let (width, left, dispose, buffer) = match index {
                31 => (1, 0, DisposalMethod::Previous, vec![1]),
                32 => (1, 1, DisposalMethod::Keep, vec![2]),
                63 => (1, 0, DisposalMethod::Background, vec![1]),
                64 => (1, 1, DisposalMethod::Keep, vec![2]),
                _ => (2, 0, DisposalMethod::Keep, vec![0, 0]),
            };
            let frame = gif::Frame { width, height: 1, left, dispose, delay: 5, buffer: std::borrow::Cow::Owned(buffer), ..gif::Frame::default() };
            encoder.write_frame(&frame).unwrap();
        }
        encoder.into_inner().unwrap()
    }

    fn pixels(batch: &TrimBatch) -> image::RgbaImage {
        let bytes = base64::engine::general_purpose::STANDARD.decode(batch.data_url.trim_start_matches("data:image/png;base64,")).unwrap();
        image::load_from_memory(&bytes).unwrap().to_rgba8()
    }

    #[test]
    fn batches_keep_order_and_cross_batch_disposal() {
        let mut batches = Vec::new();
        stream_thumbnails(&fixture(), &(0..66).collect::<Vec<_>>(), &AtomicBool::new(false), |batch| { batches.push(batch); Ok(()) }).unwrap();
        assert_eq!(batches.iter().map(|batch| (batch.indices[0], batch.indices.len())).collect::<Vec<_>>(), vec![(0, 32), (32, 32), (64, 2)]);
        let second = pixels(&batches[1]);
        assert_eq!(second.get_pixel(0, 0).0, [10, 20, 30, 255]);
        assert_eq!(second.get_pixel(1, 0).0, [0, 200, 0, 255]);
        let third = pixels(&batches[2]);
        assert_eq!(third.get_pixel(0, 0).0, [0, 0, 0, 0]);
        assert_eq!(third.get_pixel(1, 0).0, [0, 200, 0, 255]);
    }

    #[test]
    fn cancellation_stops_after_current_batch() {
        let cancelled = AtomicBool::new(false);
        let mut count = 0;
        stream_thumbnails(&fixture(), &(0..66).collect::<Vec<_>>(), &cancelled, |_| { count += 1; cancelled.store(true, Ordering::Relaxed); Ok(()) }).unwrap();
        assert_eq!(count, 1);
        stream_thumbnails(b"not a gif", &[0], &cancelled, |_| panic!("cancelled job emitted")).unwrap();
    }

    #[test]
    fn overview_and_detail_cancel_independently() {
        let jobs = ThumbnailJobs::default();
        let old = jobs.start("old".into());
        let new = jobs.start("new".into());
        assert!(!old.load(Ordering::Relaxed));
        jobs.cancel("old");
        assert!(old.load(Ordering::Relaxed));
        assert!(!new.load(Ordering::Relaxed));
        jobs.cancel("new");
        assert!(new.load(Ordering::Relaxed));
    }

    #[test]
    fn invalid_data_and_closed_receiver_return_errors() {
        assert!(stream_thumbnails(b"not a gif", &[0], &AtomicBool::new(false), |_| Ok(())).is_err());
        assert_eq!(stream_thumbnails(&fixture(), &[0], &AtomicBool::new(false), |_| Err("closed".into())).err().as_deref(), Some("closed"));
        for indices in [vec![66], vec![2, 1], vec![1, 1]] {
            assert!(stream_thumbnails(&fixture(), &indices, &AtomicBool::new(false), |_| Ok(())).is_err());
        }
    }

    #[test]
    fn sparse_frames_keep_composition_and_only_emit_requested() {
        let mut batches = Vec::new();
        stream_thumbnails(&fixture(), &[32, 64], &AtomicBool::new(false), |batch| { batches.push(batch); Ok(()) }).unwrap();
        assert_eq!(batches.len(), 1);
        assert_eq!(batches[0].indices, [32, 64]);
        let sheet = pixels(&batches[0]);
        assert_eq!(sheet.dimensions(), (4, 1));
        assert_eq!(sheet.get_pixel(0, 0).0, [10, 20, 30, 255]);
        assert_eq!(sheet.get_pixel(1, 0).0, [0, 200, 0, 255]);
        assert_eq!(sheet.get_pixel(2, 0).0, [0, 0, 0, 0]);
        assert_eq!(sheet.get_pixel(3, 0).0, [0, 200, 0, 255]);
    }
}
