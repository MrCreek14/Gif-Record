//! Content-adaptive, opaque GIF frames. Small palettes retain exact RGB values.
//! Complex frames train NeuQuant on a bounded sample balanced across color bins.

use color_quant::NeuQuant;
use std::borrow::Cow;
use std::collections::HashMap;

const MAX_TRAINING_PIXELS: usize = 32_768;
const COVERAGE_COLORS: usize = 16;

pub fn quantize_bgra(
    bgra: &[u8],
    width: u32,
    height: u32,
    dither: bool,
) -> Result<gif::Frame<'static>, String> {
    quantize_with_limit(bgra, width, height, dither, 256)
}

fn quantize_with_limit(
    bgra: &[u8],
    width: u32,
    height: u32,
    dither: bool,
    color_limit: usize,
) -> Result<gif::Frame<'static>, String> {
    if width == 0 || height == 0 || width > u16::MAX as u32 || height > u16::MAX as u32 {
        return Err("GIF 帧尺寸无效".into());
    }
    let pixels = width as usize * height as usize;
    if bgra.len() != pixels * 4 {
        return Err("GIF 帧像素数量与尺寸不一致".into());
    }

    // Screen-capture DIB alpha is undefined. Every captured pixel is opaque.
    let mut lookup = HashMap::with_capacity(256);
    let mut palette = Vec::with_capacity(768);
    let mut indices = Vec::with_capacity(pixels);
    for p in bgra.chunks_exact(4) {
        let rgb = [p[2], p[1], p[0]];
        let index = match lookup.get(&rgb) {
            Some(&index) => index,
            None if lookup.len() < color_limit => {
                let index = lookup.len() as u8;
                lookup.insert(rgb, index);
                palette.extend_from_slice(&rgb);
                index
            }
            None => break,
        };
        indices.push(index);
    }

    if indices.len() != pixels {
        let (sample, colors) = training_sample(bgra);
        let base_colors = color_limit - COVERAGE_COLORS;
        let quantizer = NeuQuant::new(1, base_colors, &sample);
        palette = quantizer.color_map_rgb();
        add_coverage_colors(&quantizer, &mut palette, &colors);
        let mut mapper = ColorMapper::new(&quantizer, &palette, base_colors);
        indices = if dither {
            diffuse(bgra, width as usize, height as usize, &mut mapper, &palette)
        } else {
            bgra.chunks_exact(4)
                .map(|p| mapper.index_of(&[p[2], p[1], p[0], 255]) as u8)
                .collect()
        };
    }

    Ok(gif::Frame {
        width: width as u16,
        height: height as u16,
        buffer: Cow::Owned(indices),
        palette: Some(palette),
        dispose: gif::DisposalMethod::Keep,
        ..Default::default()
    })
}

/// A screen's small icons must not lose their hues to large neutral backgrounds.
/// Group the whole frame into 5-bit RGB bins and use sqrt(frequency) weights:
/// common colors still matter, while rare, distinct colors receive training time.
/// Bins affect training only; mapping and the resulting palette retain 8-bit RGB.
struct TrainingColor {
    rgba: [u8; 4],
    count: u64,
}

fn training_sample(bgra: &[u8]) -> (Vec<u8>, Vec<TrainingColor>) {
    let mut bins = vec![[0u64; 4]; 32_768];
    for p in bgra.chunks_exact(4) {
        let key = ((p[2] as usize >> 3) << 10) | ((p[1] as usize >> 3) << 5) | (p[0] as usize >> 3);
        let bin = &mut bins[key];
        bin[0] += 1;
        bin[1] += p[2] as u64;
        bin[2] += p[1] as u64;
        bin[3] += p[0] as u64;
    }
    let weight: f64 = bins.iter().map(|b| (b[0] as f64).sqrt()).sum();
    let count = (bgra.len() / 4).min(MAX_TRAINING_PIXELS);
    let mut sample = Vec::with_capacity(count * 4);
    let mut colors = Vec::new();
    let mut cumulative = 0.0;
    for bin in bins.iter().filter(|b| b[0] > 0) {
        cumulative += (bin[0] as f64).sqrt();
        let end = ((cumulative / weight * count as f64).round() as usize).min(count);
        let rgb = [
            ((bin[1] + bin[0] / 2) / bin[0]) as u8,
            ((bin[2] + bin[0] / 2) / bin[0]) as u8,
            ((bin[3] + bin[0] / 2) / bin[0]) as u8,
            255,
        ];
        while sample.len() / 4 < end {
            sample.extend_from_slice(&rgb);
        }
        colors.push(TrainingColor {
            rgba: rgb,
            count: bin[0],
        });
    }
    (sample, colors)
}

/// Reserve a small part of the palette for colors that the trained network still
/// represents poorly. This protects distinct icons and flat UI colors without
/// hard-coding brands or giving a single pixel the same weight as a large area.
fn add_coverage_colors(quantizer: &NeuQuant, palette: &mut Vec<u8>, colors: &[TrainingColor]) {
    let mut errors: Vec<u32> = colors
        .iter()
        .map(|color| {
            let index = quantizer.index_of(&color.rgba) * 3;
            rgb_error(&color.rgba[..3], &palette[index..index + 3])
        })
        .collect();
    let weights: Vec<f64> = colors
        .iter()
        .map(|color| (color.count as f64).sqrt())
        .collect();
    for _ in 0..COVERAGE_COLORS {
        let candidate = (0..colors.len())
            .filter(|&i| errors[i] > 16)
            .max_by(|&a, &b| {
                (errors[a] as f64 * weights[a]).total_cmp(&(errors[b] as f64 * weights[b]))
            });
        let Some(index) = candidate else {
            break;
        };
        let rgb = &colors[index].rgba[..3];
        palette.extend_from_slice(rgb);
        for (error, color) in errors.iter_mut().zip(colors) {
            *error = (*error).min(rgb_error(&color.rgba[..3], rgb));
        }
    }
}

fn rgb_error(a: &[u8], b: &[u8]) -> u32 {
    (0..3)
        .map(|c| (a[c] as i32 - b[c] as i32).pow(2) as u32)
        .sum()
}

/// Cache exact 24-bit colors, without reducing channel precision. Repeated UI
/// colors and neighboring gradient pixels avoid another nearest-color search.
struct ColorMapper<'a> {
    quantizer: &'a NeuQuant,
    palette: &'a [u8],
    keys: Vec<u32>,
    indices: Vec<u8>,
    base_colors: usize,
}

trait MapColor {
    fn index_of(&mut self, pixel: &[u8; 4]) -> usize;
}

impl MapColor for ColorMapper<'_> {
    fn index_of(&mut self, pixel: &[u8; 4]) -> usize {
        ColorMapper::index_of(self, pixel)
    }
}

impl<'a> ColorMapper<'a> {
    fn new(quantizer: &'a NeuQuant, palette: &'a [u8], base_colors: usize) -> Self {
        Self {
            quantizer,
            palette,
            keys: vec![u32::MAX; 65_536],
            indices: vec![0; 65_536],
            base_colors,
        }
    }

    fn index_of(&mut self, pixel: &[u8; 4]) -> usize {
        let key = (pixel[0] as u32) << 16 | (pixel[1] as u32) << 8 | pixel[2] as u32;
        let slot = (key.wrapping_mul(0x9e37_79b1) >> 16) as usize;
        if self.keys[slot] != key {
            let mut index = self.quantizer.index_of(pixel);
            let base = &self.palette[index * 3..index * 3 + 3];
            let mut distance = (0..3)
                .map(|c| pixel[c].abs_diff(base[c]) as u32)
                .sum::<u32>();
            for (extra, color) in self.palette[self.base_colors * 3..]
                .chunks_exact(3)
                .enumerate()
            {
                let green = pixel[1].abs_diff(color[1]) as u32;
                if green >= distance {
                    continue;
                }
                let error =
                    green + pixel[0].abs_diff(color[0]) as u32 + pixel[2].abs_diff(color[2]) as u32;
                if error < distance {
                    distance = error;
                    index = self.base_colors + extra;
                }
            }
            self.indices[slot] = index as u8;
            self.keys[slot] = key;
        }
        self.indices[slot] as usize
    }
}

/// Serpentine Floyd–Steinberg diffusion with bounded errors and reduced strength.
/// Exact palette colors absorb incoming error so flat areas stay clean.
fn diffuse(
    bgra: &[u8],
    width: usize,
    height: usize,
    mapper: &mut impl MapColor,
    palette: &[u8],
) -> Vec<u8> {
    let mut result = vec![0; width * height];
    let mut current = vec![[0f32; 3]; width + 2];
    let mut next = current.clone();
    for y in 0..height {
        let reverse = y % 2 == 1;
        for step in 0..width {
            let x = if reverse { width - 1 - step } else { step };
            let offset = (y * width + x) * 4;
            let p = &bgra[offset..offset + 4];
            let original = [p[2], p[1], p[0], 255];
            let plain = mapper.index_of(&original);
            if palette[plain * 3..plain * 3 + 3] == original[..3] {
                result[y * width + x] = plain as u8;
                continue;
            }
            let mut adjusted = original;
            for c in 0..3 {
                adjusted[c] = (original[c] as f32 + current[x + 1][c])
                    .round()
                    .clamp(0.0, 255.0) as u8;
            }
            let index = mapper.index_of(&adjusted);
            result[y * width + x] = index as u8;
            let forward = if reverse { x } else { x + 2 };
            let backward = if reverse { x + 2 } else { x };
            for c in 0..3 {
                let error =
                    (adjusted[c] as f32 - palette[index * 3 + c] as f32).clamp(-16.0, 16.0) * 0.75;
                current[forward][c] += error * 7.0 / 16.0;
                next[backward][c] += error * 3.0 / 16.0;
                next[x + 1][c] += error * 5.0 / 16.0;
                next[forward][c] += error / 16.0;
            }
        }
        std::mem::swap(&mut current, &mut next);
        next.fill([0.0; 3]);
    }
    result
}

/// Retain a palette while it covers the scene. Changing an animation or cursor
/// must not change the quantization of every static shadow on the desktop.
/// A new scene or a poorly represented icon can still request a new palette.
#[derive(Default)]
pub struct RecordingQuantizer {
    previous: Vec<u8>,
    size: Option<(u32, u32)>,
    mapper: Option<StableMapper>,
}

impl RecordingQuantizer {
    pub fn quantize(
        &mut self,
        bgra: Vec<u8>,
        width: u32,
        height: u32,
        dither: bool,
    ) -> Result<gif::Frame<'static>, String> {
        if width == 0 || height == 0 || width > u16::MAX as u32 || height > u16::MAX as u32 {
            return Err("GIF 帧尺寸无效".into());
        }
        if bgra.len() != width as usize * height as usize * 4 {
            return Err("GIF 帧像素数量与尺寸不一致".into());
        }
        if self.size.is_some_and(|size| size != (width, height)) {
            return Err("GIF 画布尺寸不能在录制中改变".into());
        }
        let first = self.previous.is_empty();
        let mut bounds = (width, height, 0, 0);
        if !first {
            for (i, (p, old)) in bgra
                .chunks_exact(4)
                .zip(self.previous.chunks_exact(4))
                .enumerate()
            {
                // GDI alpha is undefined; it must not create false changes.
                if p[..3] != old[..3] {
                    let (x, y) = (i as u32 % width, i as u32 / width);
                    bounds.0 = bounds.0.min(x);
                    bounds.1 = bounds.1.min(y);
                    bounds.2 = bounds.2.max(x + 1);
                    bounds.3 = bounds.3.max(y + 1);
                }
            }
        }
        if !first && bounds.0 == width {
            self.previous = bgra;
            return Ok(gif::Frame {
                width: 1,
                height: 1,
                buffer: Cow::Owned(vec![0]),
                palette: Some(vec![0, 0, 0]),
                transparent: Some(0),
                dispose: gif::DisposalMethod::Keep,
                ..Default::default()
            });
        }

        let refresh = match self.mapper.as_mut() {
            None => true,
            Some(mapper) => mapper.needs_refresh(&bgra, &self.previous),
        };
        if refresh {
            // Reserve one index for unchanged pixels in subsequent patches.
            let frame = quantize_with_limit(&bgra, width, height, false, 255)?;
            self.mapper = Some(StableMapper::new(frame.palette.unwrap()));
        }
        let mapper = self.mapper.as_mut().unwrap();
        let palette = mapper.palette.clone();
        let indices = if dither {
            // Keep diffusion anchored to canvas coordinates, even for a patch.
            diffuse(&bgra, width as usize, height as usize, mapper, &palette)
        } else {
            bgra.chunks_exact(4)
                .enumerate()
                .map(|(i, p)| {
                    // The patch will make these pixels transparent. Avoid a
                    // nearest-color lookup for a static, high-color desktop.
                    if !first && p[..3] == self.previous[i * 4..i * 4 + 3] {
                        0
                    } else {
                        mapper.index_of(&[p[2], p[1], p[0], 255]) as u8
                    }
                })
                .collect()
        };
        let mut frame = gif::Frame {
            width: width as u16,
            height: height as u16,
            buffer: Cow::Owned(indices),
            palette: Some(palette),
            dispose: gif::DisposalMethod::Keep,
            ..Default::default()
        };
        if !first {
            frame = delta_frame(frame, &bgra, &self.previous, bounds);
        }
        self.previous = bgra;
        self.size = Some((width, height));
        Ok(frame)
    }
}

/// Cached nearest-color search over a palette sorted by its green channel.
/// Unlike retraining NeuQuant, this mapping stays fixed between scene changes.
struct StableMapper {
    palette: Vec<u8>,
    by_green: Vec<usize>,
    keys: Vec<u32>,
    indices: Vec<u8>,
}

impl StableMapper {
    fn new(palette: Vec<u8>) -> Self {
        let mut by_green: Vec<usize> = (0..palette.len() / 3).collect();
        by_green.sort_by_key(|&i| palette[i * 3 + 1]);
        Self {
            palette,
            by_green,
            keys: vec![u32::MAX; 65_536],
            indices: vec![0; 65_536],
        }
    }

    fn needs_refresh(&mut self, bgra: &[u8], previous: &[u8]) -> bool {
        for (p, old) in bgra.chunks_exact(4).zip(previous.chunks_exact(4)) {
            if p[..3] == old[..3] {
                continue;
            }
            let index = self.index_of(&[p[2], p[1], p[0], 255]);
            let color = &self.palette[index * 3..index * 3 + 3];
            let error: u32 = (0..3).map(|c| p[2 - c].abs_diff(color[c]) as u32).sum();
            // Average channel error >16 merits another palette, even for a
            // tiny new detail. Small source fluctuations (<=4/channel) alone
            // must not repeatedly retrain an already approximate gradient.
            if error > 48 && (0..3).any(|c| p[c].abs_diff(old[c]) > 4) {
                return true;
            }
        }
        false
    }
}

impl MapColor for StableMapper {
    fn index_of(&mut self, pixel: &[u8; 4]) -> usize {
        let key = (pixel[0] as u32) << 16 | (pixel[1] as u32) << 8 | pixel[2] as u32;
        let slot = (key.wrapping_mul(0x9e37_79b1) >> 16) as usize;
        if self.keys[slot] == key {
            return self.indices[slot] as usize;
        }
        let split = self
            .by_green
            .partition_point(|&i| self.palette[i * 3 + 1] < pixel[1]);
        let mut best = 0;
        let mut distance = u32::MAX;
        for (reverse, indices) in [
            (false, &self.by_green[split..]),
            (true, &self.by_green[..split]),
        ] {
            for step in 0..indices.len() {
                let index = indices[if reverse {
                    indices.len() - 1 - step
                } else {
                    step
                }];
                let color = &self.palette[index * 3..index * 3 + 3];
                let green = pixel[1].abs_diff(color[1]) as u32;
                if green > distance {
                    break;
                }
                let error =
                    green + pixel[0].abs_diff(color[0]) as u32 + pixel[2].abs_diff(color[2]) as u32;
                if error < distance || (error == distance && index < best) {
                    best = index;
                    distance = error;
                }
            }
        }
        self.keys[slot] = key;
        self.indices[slot] = best as u8;
        best
    }
}

/// Unchanged source pixels keep their previously displayed RGB, including when
/// new content needs another local palette. Transparency means "leave canvas
/// untouched", not alpha blending. First frames always replace the whole canvas.
fn delta_frame(
    frame: gif::Frame<'static>,
    bgra: &[u8],
    previous: &[u8],
    (left, top, right, bottom): (u32, u32, u32, u32),
) -> gif::Frame<'static> {
    let width = frame.width as usize;
    let palette = frame.palette.as_ref().unwrap();
    let mut local_palette = Vec::new();
    let mut remap = [None; 256];
    let mut indices = Vec::with_capacity((right - left) as usize * (bottom - top) as usize);
    let mut holes = false;
    for y in top..bottom {
        for x in left..right {
            let pixel = y as usize * width + x as usize;
            if bgra[pixel * 4..pixel * 4 + 3] == previous[pixel * 4..pixel * 4 + 3] {
                indices.push(255);
                holes = true;
                continue;
            }
            let index = frame.buffer[pixel] as usize;
            let mapped = *remap[index].get_or_insert_with(|| {
                let mapped = (local_palette.len() / 3) as u8;
                local_palette.extend_from_slice(&palette[index * 3..index * 3 + 3]);
                mapped
            });
            indices.push(mapped);
        }
    }
    debug_assert!(local_palette.len() <= 255 * 3);
    let transparent = if holes {
        let index = (local_palette.len() / 3) as u8;
        local_palette.extend_from_slice(&[0, 0, 0]);
        for p in &mut indices {
            if *p == 255 {
                *p = index;
            }
        }
        Some(index)
    } else {
        None
    };
    gif::Frame {
        left: left as u16,
        top: top as u16,
        width: (right - left) as u16,
        height: (bottom - top) as u16,
        buffer: Cow::Owned(indices),
        palette: Some(local_palette),
        transparent,
        dispose: gif::DisposalMethod::Keep,
        ..Default::default()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn glass_frame(width: usize, height: usize) -> Vec<u8> {
        (0..height)
            .flat_map(|y| {
                (0..width).flat_map(move |x| {
                    [
                        190 + (x * 55 / width) as u8,
                        185 + (y * 60 / height) as u8,
                        180 + ((x + y) * 65 / (width + height)) as u8,
                        0,
                    ]
                })
            })
            .collect()
    }

    fn composite(canvas: &mut [[u8; 3]], width: usize, frame: &gif::Frame<'_>) {
        let palette = frame.palette.as_ref().unwrap();
        for y in 0..frame.height as usize {
            for x in 0..frame.width as usize {
                let index = frame.buffer[y * frame.width as usize + x];
                if frame.transparent == Some(index) {
                    continue;
                }
                let offset = index as usize * 3;
                canvas[(frame.top as usize + y) * width + frame.left as usize + x]
                    .copy_from_slice(&palette[offset..offset + 3]);
            }
        }
    }

    #[test]
    fn unchanged_glass_pixels_do_not_flicker_when_scene_colors_change() {
        let (width, height) = (400usize, 240usize);
        let base = glass_frame(width, height);
        for dither in [false, true] {
            let mut quantizer = RecordingQuantizer::default();
            let mut canvas = vec![[0; 3]; width * height];
            let mut previous = base.clone();
            let frame = quantizer
                .quantize(base.clone(), width as u32, height as u32, dither)
                .unwrap();
            composite(&mut canvas, width, &frame);
            for rgb in [[6, 199, 98], [235, 35, 55], [32, 115, 245], [173, 50, 239]] {
                let mut source = base.clone();
                for y in 200..216 {
                    for x in 180..196 {
                        source[(y * width + x) * 4..(y * width + x) * 4 + 4]
                            .copy_from_slice(&[rgb[2], rgb[1], rgb[0], 0]);
                    }
                }
                let old_canvas = canvas.clone();
                let frame = quantizer
                    .quantize(source.clone(), width as u32, height as u32, dither)
                    .unwrap();
                composite(&mut canvas, width, &frame);
                for (i, (p, old)) in source
                    .chunks_exact(4)
                    .zip(previous.chunks_exact(4))
                    .enumerate()
                {
                    if p[..3] == old[..3] {
                        assert_eq!(
                            canvas[i], old_canvas[i],
                            "static pixel {i} flickered, dither={dither}"
                        );
                    }
                }
                let actual = canvas[208 * width + 188];
                let error: u32 = (0..3).map(|c| rgb[c].abs_diff(actual[c]) as u32).sum();
                assert!(error < 36, "new icon {rgb:?} became {actual:?}");
                previous = source;
            }
        }
    }

    #[test]
    fn moving_cursor_restores_shadow_colors_and_alpha_does_not_create_changes() {
        let (width, height) = (400usize, 240usize);
        let mut base = glass_frame(width, height);
        base[0..4].copy_from_slice(&[0, 0, 0, 0]);
        base[4..8].copy_from_slice(&[255, 255, 255, 0]);
        let mut quantizer = RecordingQuantizer::default();
        let mut canvas = vec![[0; 3]; width * height];
        let first = quantizer
            .quantize(base.clone(), width as u32, height as u32, false)
            .unwrap();
        composite(&mut canvas, width, &first);
        let original = canvas.clone();
        for step in 0..8 {
            let mut source = base.clone();
            for y in 90..106 {
                for x in 60 + step * 20..76 + step * 20 {
                    source[(y * width + x) * 4..(y * width + x) * 4 + 3].fill(0);
                }
            }
            let frame = quantizer
                .quantize(source, width as u32, height as u32, false)
                .unwrap();
            composite(&mut canvas, width, &frame);
        }
        let frame = quantizer
            .quantize(base.clone(), width as u32, height as u32, false)
            .unwrap();
        composite(&mut canvas, width, &frame);
        assert_eq!(canvas, original, "moving cursor left patches in the shadow");
        for pixel in base.chunks_exact_mut(4) {
            pixel[3] = 255;
        }
        let hold = quantizer
            .quantize(base, width as u32, height as u32, false)
            .unwrap();
        assert_eq!((hold.width, hold.height), (1, 1));
        assert_eq!(hold.transparent, Some(0));
        assert!(quantizer.quantize(vec![0; 8 * 8 * 4], 8, 8, false).is_err());
    }

    #[test]
    fn nearest_color_cache_matches_exhaustive_palette_search() {
        let palette: Vec<u8> = (0..255u32)
            .flat_map(|i| {
                [
                    (i * 73 % 256) as u8,
                    (i * 37 % 256) as u8,
                    (i * 131 % 256) as u8,
                ]
            })
            .collect();
        let mut mapper = StableMapper::new(palette.clone());
        for i in 0..4096u32 {
            let rgba = [
                (i * 17 % 256) as u8,
                (i * 57 % 256) as u8,
                (i * 31 % 256) as u8,
                255,
            ];
            let expected = palette
                .chunks_exact(3)
                .enumerate()
                .min_by_key(|(_, p)| (0..3).map(|c| rgba[c].abs_diff(p[c]) as u32).sum::<u32>())
                .unwrap()
                .0;
            assert_eq!(mapper.index_of(&rgba), expected);
            assert_eq!(mapper.index_of(&rgba), expected);
        }
    }

    fn decoded(frame: &gif::Frame<'_>) -> Vec<[u8; 3]> {
        let palette = frame.palette.as_ref().unwrap();
        frame
            .buffer
            .iter()
            .map(|i| {
                let offset = *i as usize * 3;
                [palette[offset], palette[offset + 1], palette[offset + 2]]
            })
            .collect()
    }

    #[test]
    fn adaptive_palette_preserves_muted_colors_and_ignores_gdi_alpha() {
        let colors = [
            [59, 66, 80],
            [210, 183, 168],
            [143, 165, 181],
            [0, 0, 0],
            [255, 255, 255],
        ];
        let bgra: Vec<u8> = colors.iter().flat_map(|p| [p[2], p[1], p[0], 0]).collect();
        for dither in [false, true] {
            let frame = quantize_bgra(&bgra, 5, 1, dither).unwrap();
            assert_eq!(frame.transparent, None);
            assert_eq!(decoded(&frame), colors);
        }
    }

    #[test]
    fn adaptive_rejects_invalid_frame_buffers() {
        assert!(quantize_bgra(&[0; 3], 1, 1, false).is_err());
        assert!(quantize_bgra(&[], 0, 1, false).is_err());
        assert!(quantize_bgra(&[], 65536, 1, false).is_err());
    }

    #[test]
    fn all_256_colors_remain_exact() {
        let bgra: Vec<u8> = (0..=255).flat_map(|v| [v, v, v, 0]).collect();
        let frame = quantize_bgra(&bgra, 256, 1, true).unwrap();
        assert_eq!(frame.palette.as_ref().unwrap().len(), 768);
        assert_eq!(
            decoded(&frame),
            (0..=255).map(|v| [v, v, v]).collect::<Vec<_>>()
        );
    }

    #[test]
    fn bounded_sampling_preserves_repeating_colored_details() {
        let bgra: Vec<u8> = (0..256u32)
            .flat_map(|y| {
                (0..512u32).flat_map(move |x| {
                    if x % 4 == 0 {
                        [255, 255, 255, 0]
                    } else {
                        [180, 80 + (y / 2) as u8, 40 + (x / 4) as u8, 0]
                    }
                })
            })
            .collect();
        let frame = quantize_bgra(&bgra, 512, 256, false).unwrap();
        let colors = frame.palette.unwrap();
        assert!(
            colors
                .chunks_exact(3)
                .any(|p| p[2] as i32 - p[0] as i32 > 80),
            "sampling aliased the white columns and discarded blue details"
        );
    }

    #[test]
    fn small_saturated_icons_keep_their_colors_on_a_large_desktop() {
        let (width, height) = (1600usize, 900usize);
        let mut bgra: Vec<u8> = (0..height)
            .flat_map(|y| {
                (0..width).flat_map(move |x| {
                    if y < 240 {
                        [
                            70 + (x * 140 / width) as u8,
                            50 + (y * 100 / 240) as u8,
                            35 + (x * 110 / width) as u8,
                            0,
                        ]
                    } else {
                        [245, 245, 245, 0]
                    }
                })
            })
            .collect();
        let colors = [
            [6, 199, 98],
            [235, 35, 55],
            [32, 115, 245],
            [245, 189, 21],
            [173, 50, 239],
        ];
        for (i, rgb) in colors.iter().enumerate() {
            for y in 800..816 {
                for x in 80 + i * 40..96 + i * 40 {
                    let offset = (y * width + x) * 4;
                    bgra[offset..offset + 4].copy_from_slice(&[rgb[2], rgb[1], rgb[0], 0]);
                }
            }
        }
        for dither in [false, true] {
            let frame = quantize_bgra(&bgra, width as u32, height as u32, dither).unwrap();
            let output = decoded(&frame);
            for (i, rgb) in colors.iter().enumerate() {
                let actual = output[808 * width + 88 + i * 40];
                let error: i32 = (0..3)
                    .map(|c| (actual[c] as i32 - rgb[c] as i32).abs())
                    .sum();
                assert!(
                    error < 36,
                    "icon {rgb:?} changed to {actual:?}, dither={dither}, error={error}"
                );
            }
        }
    }

    #[test]
    fn adaptive_gradient_fidelity_and_dithering() {
        let (width, height) = (320u32, 64u32);
        let bgra: Vec<u8> = (0..height)
            .flat_map(|y| {
                (0..width).flat_map(move |x| {
                    [
                        65 + (x * 170 / width) as u8,
                        50 + (x * 175 / width) as u8,
                        40 + (x * 180 / width) as u8 + (y / 8) as u8,
                        0,
                    ]
                })
            })
            .collect();
        let plain = quantize_bgra(&bgra, width, height, false).unwrap();
        let dithered = quantize_bgra(&bgra, width, height, true).unwrap();
        let repeat = quantize_bgra(&bgra, width, height, true).unwrap();
        assert_ne!(plain.buffer, dithered.buffer);
        assert_eq!(dithered.buffer, repeat.buffer);
        assert_eq!(dithered.palette, repeat.palette);
        for frame in [plain, dithered] {
            let output = decoded(&frame);
            let mse: f64 = output
                .iter()
                .zip(bgra.chunks_exact(4))
                .map(|(q, p)| {
                    (0..3)
                        .map(|c| (q[c] as f64 - p[2 - c] as f64).powi(2))
                        .sum::<f64>()
                })
                .sum::<f64>()
                / (output.len() * 3) as f64;
            assert!(mse.sqrt() < 5.0, "gradient RGB RMSE {}", mse.sqrt());
            assert_eq!(frame.transparent, None);
        }
    }
}
