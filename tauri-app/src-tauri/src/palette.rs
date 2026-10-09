//! Fixed 256-color global palette (6x6x6 color cube + 40 grayscale steps).
//! A 15-bit RGB -> nearest-index lookup table is built once and reused, so a
//! per-frame BGRA -> index pass is O(n) with no per-pixel nearest search.

use std::sync::OnceLock;

pub const PALETTE_SIZE: usize = 256;
pub const LUT_SIZE: usize = 32768; // 2^15

/// Build the fixed palette: 216 cube colors + 40 grayscale entries.
fn build_palette() -> [(u8, u8, u8); PALETTE_SIZE] {
    let mut p = [(0u8, 0u8, 0u8); PALETTE_SIZE];
    let mut i = 0usize;
    for r in 0..6u32 {
        for g in 0..6u32 {
            for b in 0..6u32 {
                p[i] = ((r * 51) as u8, (g * 51) as u8, (b * 51) as u8);
                i += 1;
            }
        }
    }
    for k in 0..40u32 {
        let v = (k * 255 / 39) as u8;
        p[i] = (v, v, v);
        i += 1;
    }
    debug_assert_eq!(i, PALETTE_SIZE);
    p
}

/// The shared palette.
pub fn palette() -> &'static [(u8, u8, u8); PALETTE_SIZE] {
    static P: OnceLock<[(u8, u8, u8); PALETTE_SIZE]> = OnceLock::new();
    P.get_or_init(build_palette)
}

/// Flat r,g,b byte palette suitable for the GIF encoder (768 bytes).
pub fn palette_flat() -> &'static [u8; PALETTE_SIZE * 3] {
    static F: OnceLock<Box<[u8; PALETTE_SIZE * 3]>> = OnceLock::new();
    F.get_or_init(|| {
        let pal = palette();
        let mut a = Box::new([0u8; PALETTE_SIZE * 3]);
        for (i, c) in pal.iter().enumerate() {
            a[i * 3] = c.0;
            a[i * 3 + 1] = c.1;
            a[i * 3 + 2] = c.2;
        }
        a
    })
}

fn expand5(v: usize) -> i32 {
    ((v << 3) | (v >> 2)) as i32
}

/// 15-bit RGB -> nearest palette index, computed once.
fn build_lut() -> Box<[u8; LUT_SIZE]> {
    let pal = palette();
    let mut lut = Box::new([0u8; LUT_SIZE]);
    for r5 in 0..32usize {
        for g5 in 0..32usize {
            for b5 in 0..32usize {
                let r = expand5(r5);
                let g = expand5(g5);
                let b = expand5(b5);
                let mut best = 0usize;
                let mut best_d = u32::MAX;
                for (i, c) in pal.iter().enumerate() {
                    let dr = r - c.0 as i32;
                    let dg = g - c.1 as i32;
                    let db = b - c.2 as i32;
                    let d = (dr * dr + dg * dg + db * db) as u32;
                    if d < best_d {
                        best_d = d;
                        best = i;
                        if d == 0 {
                            break;
                        }
                    }
                }
                lut[(r5 << 10) | (g5 << 5) | b5] = best as u8;
            }
        }
    }
    lut
}

/// The shared 15-bit lookup table (initialized once, globally).
pub fn lut() -> &'static [u8; LUT_SIZE] {
    static L: OnceLock<Box<[u8; LUT_SIZE]>> = OnceLock::new();
    L.get_or_init(build_lut)
}

#[inline]
fn quantize(b: u8, g: u8, r: u8) -> usize {
    ((r as usize >> 3) << 10) | ((g as usize >> 3) << 5) | (b as usize >> 3)
}

/// Map a BGRA frame to palette indices. O(pixels).
pub fn map_bgra_to_indices(bgra: &[u8]) -> Vec<u8> {
    let lut = lut();
    let mut out = Vec::with_capacity(bgra.len() / 4);
    for px in bgra.chunks_exact(4) {
        out.push(lut[quantize(px[0], px[1], px[2])]);
    }
    out
}
pub fn map_bgra_dithered(bgra:&[u8],width:u32,height:u32)->Vec<u8>{
    const BAYER:[[i32;4];4]=[[0,8,2,10],[12,4,14,6],[3,11,1,9],[15,7,13,5]];
    let lookup=lut();let colors=palette();let width=width.max(1) as usize;
    bgra.chunks_exact(4).take(width*height as usize).enumerate().map(|(i,p)|{
        let plain=lookup[quantize(p[0],p[1],p[2])];let c=colors[plain as usize];
        if c==(p[2],p[1],p[0]){return plain;}
        let amplitude=if p[0]==p[1]&&p[1]==p[2]{6}else{51};
        let offset=(BAYER[(i/width)%4][i%4]*2-15)*amplitude/32;
        let adjust=|v:u8|(v as i32+offset).clamp(0,255) as u8;
        lookup[quantize(adjust(p[0]),adjust(p[1]),adjust(p[2]))]
    }).collect()
}

/// Map a BGRA frame into a reusable buffer to avoid per-frame allocation.
pub fn map_bgra_into(bgra: &[u8], out: &mut Vec<u8>) {
    let lut = lut();
    out.clear();
    out.reserve(bgra.len() / 4);
    for px in bgra.chunks_exact(4) {
        out.push(lut[quantize(px[0], px[1], px[2])]);
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn dither_preserves_flat_color_and_breaks_gradient_banding(){
        let black=vec![0u8;64*4];assert_eq!(super::map_bgra_dithered(&black,8,8),super::map_bgra_to_indices(&black));
        let gradient:Vec<u8>=(0..64).flat_map(|x|{let v=100+(x%8) as u8;[v,50,140,255]}).collect();
        let dither=super::map_bgra_dithered(&gradient,8,8);
        assert_ne!(dither,super::map_bgra_to_indices(&gradient));assert_eq!(dither,super::map_bgra_dithered(&gradient,8,8));
    }
    use super::*;

    fn mapped(r: u8, g: u8, b: u8) -> (u8, u8, u8) {
        let idx = map_bgra_to_indices(&[b, g, r, 255]);
        palette()[idx[0] as usize]
    }

    #[test]
    fn palette_shape() {
        assert_eq!(palette().len(), 256);
        assert_eq!(palette_flat().len(), 768);
        // corners of the cube
        assert_eq!(palette()[0], (0, 0, 0));
        assert_eq!(palette()[215], (255, 255, 255));
    }

    #[test]
    fn black_and_white_exact() {
        assert_eq!(mapped(0, 0, 0), (0, 0, 0));
        assert_eq!(mapped(255, 255, 255), (255, 255, 255));
    }

    #[test]
    fn blue_exact() {
        assert_eq!(mapped(0, 0, 255), (0, 0, 255));
    }

    #[test]
    fn gray_fidelity() {
        for v in [64u8, 128, 192] {
            let (r, g, b) = mapped(v, v, v);
            assert_eq!(r, g);
            assert_eq!(g, b);
            let err = (r as i32 - v as i32).abs();
            assert!(err <= 8, "gray {v} mapped to {r} (err {err})");
        }
    }

    #[test]
    fn lut_is_deterministic() {
        assert!(std::ptr::eq(lut(), lut()));
    }
}
