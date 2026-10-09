//! Synthetic encode benchmark. Measures index mapping + GIF frame writing
//! (including global palette and trailer) into an in-memory buffer. Disk and
//! screen capture are deliberately excluded.

use crate::palette;
use crate::recorder::GifStream;
use std::path::Path;
use std::time::Instant;

const W: usize = 960;
const H: usize = 540;
const FRAMES: usize = 12;
const RUNS: usize = 4;
const DELAY_MS: u64 = 100;

/// Run the benchmark, writing benchmark.json, gradient.gif and noise.gif.
pub fn run(dir: &Path) -> Result<(), String> {
    std::fs::create_dir_all(dir).map_err(|e| format!("create benchmark dir: {e}"))?;

    // Time the one-off global palette + lookup table initialization.
    let t0 = Instant::now();
    let _ = palette::lut();
    let _ = palette::palette_flat();
    let palette_init_ms = t0.elapsed().as_secs_f64() * 1000.0;

    let gradient = gradient_frame();
    let noise = noise_frame();

    let (grad_bytes, grad_runs) = bench_pattern(&gradient)?;
    let (noise_bytes, noise_runs) = bench_pattern(&noise)?;

    std::fs::write(dir.join("gradient.gif"), &grad_bytes)
        .map_err(|e| format!("write gradient.gif: {e}"))?;
    std::fs::write(dir.join("noise.gif"), &noise_bytes).map_err(|e| format!("write noise.gif: {e}"))?;

    let json = format!(
        "{{\n  \"resolution\": \"{W}x{H}\",\n  \"palette_init_ms\": {:.3},\n  \"runs_per_pattern\": {RUNS},\n  \"frames_per_run\": {FRAMES},\n  \"delay_ms\": {DELAY_MS},\n  \"patterns\": {{\n    \"gradient\": {{\"runs_ms\": [{}], \"bytes\": {}}},\n    \"noise\": {{\"runs_ms\": [{}], \"bytes\": {}}}\n  }}\n}}\n",
        palette_init_ms,
        fmt_runs(&grad_runs),
        grad_bytes.len(),
        fmt_runs(&noise_runs),
        noise_bytes.len(),
    );
    std::fs::write(dir.join("benchmark.json"), json)
        .map_err(|e| format!("write benchmark.json: {e}"))?;
    Ok(())
}

fn fmt_runs(runs: &[f64]) -> String {
    runs.iter()
        .map(|v| format!("{v:.3}"))
        .collect::<Vec<_>>()
        .join(", ")
}

/// One timed run = map + encode a full animation (palette + frames + trailer).
fn bench_pattern(base: &[u8]) -> Result<(Vec<u8>, Vec<f64>), String> {
    let frames = frames_from(base);
    let mut runs = Vec::with_capacity(RUNS);
    let mut last = Vec::new();
    for _ in 0..RUNS {
        let t = Instant::now();
        let mut stream = GifStream::new(Vec::new(), W as u16, H as u16)?;
        for (i, f) in frames.iter().enumerate() {
            let idx = palette::map_bgra_to_indices(f);
            stream.push(idx, i as u64 * DELAY_MS)?;
        }
        let bytes = stream.finish(frames.len() as u64 * DELAY_MS)?;
        runs.push(t.elapsed().as_secs_f64() * 1000.0);
        last = bytes;
    }
    Ok((last, runs))
}

/// Build an animation from a base frame, tweaking a few pixels per frame.
fn frames_from(base: &[u8]) -> Vec<Vec<u8>> {
    let mut frames = Vec::with_capacity(FRAMES);
    frames.push(base.to_vec());
    for i in 1..FRAMES {
        let mut f = base.to_vec();
        for k in 0..24usize {
            let x = (i * 37 + k * 13) % (W - 1);
            let y = (i * 53 + k * 7) % (H - 1);
            let off = (y * W + x) * 4;
            f[off] = 255;
            f[off + 1] = 255;
            f[off + 2] = 255;
            f[off + 3] = 255;
        }
        frames.push(f);
    }
    frames
}

/// 960x540 BGRA gradient: B=x, G=y, R=(x+y), A=255.
fn gradient_frame() -> Vec<u8> {
    let mut buf = vec![0u8; W * H * 4];
    for y in 0..H {
        for x in 0..W {
            let off = (y * W + x) * 4;
            buf[off] = (x * 255 / W) as u8;
            buf[off + 1] = (y * 255 / H) as u8;
            buf[off + 2] = ((x + y) * 255 / 1500) as u8;
            buf[off + 3] = 255;
        }
    }
    buf
}

/// 960x540 BGRA noise using xorshift32 (seed 123456789, one draw per channel).
fn noise_frame() -> Vec<u8> {
    let mut seed: u32 = 123_456_789;
    let mut buf = vec![0u8; W * H * 4];
    let mut next = || {
        seed ^= seed << 13;
        seed ^= seed >> 17;
        seed ^= seed << 5;
        (seed & 0xff) as u8
    };
    for px in buf.chunks_exact_mut(4) {
        px[0] = next();
        px[1] = next();
        px[2] = next();
        px[3] = 255;
    }
    buf
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn gradient_corners() {
        let g = gradient_frame();
        assert_eq!(g.len(), W * H * 4);
        assert_eq!(&g[0..4], &[0, 0, 0, 255]);
        let last = (H - 1) * W + (W - 1);
        assert_eq!(&g[last * 4..last * 4 + 4], &[254, 254, 254, 255]);
    }

    #[test]
    fn noise_is_deterministic() {
        let a = noise_frame();
        let b = noise_frame();
        assert_eq!(a.len(), W * H * 4);
        assert_eq!(a, b);
    }
}
