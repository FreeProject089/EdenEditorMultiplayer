//! Arma .paa pictures (mod logos): DXT1 and DXT5 mipmaps, LZO-compressed or not, and the 16-bit
//! ARGB1555, ARGB4444 and AI88 formats, LZSS-compressed or not. Other formats return None and the caller
//! shows a placeholder. One mip no wider than `max` is decoded, never the full texture.
use super::png::Image;

pub fn decode(b: &[u8], max: u32) -> Option<Image> {
    let kind = u16::from_le_bytes([*b.first()?, *b.get(1)?]);
    let dxt5 = match kind {
        0xFF01 => false,
        0xFF05 => true,
        0x1555 | 0x4444 | 0x8080 => false,
        _ => return None,
    };
    // 0x8080 is AI88 (grey + alpha). Layout after the type: "GGAT" tags (name, u32 length, data),
    // a palette, then mips as u16 width (top bit: LZO), u16 height, a 24-bit size and the data.
    let wide16 = matches!(kind, 0x1555 | 0x4444 | 0x8080);
    let mut at = 2usize;
    while b.get(at..at + 4)? == b"GGAT" {
        let len = u32::from_le_bytes(b.get(at + 8..at + 12)?.try_into().ok()?) as usize;
        at = at.checked_add(12 + len)?;
    }
    let pal = u16::from_le_bytes([*b.get(at)?, *b.get(at + 1)?]) as usize;
    at += 2 + pal * 3;
    let mut best: Option<(u32, u32, bool, usize, usize)> = None;
    for _ in 0..16 {
        let w = u16::from_le_bytes([*b.get(at)?, *b.get(at + 1)?]);
        let h = u16::from_le_bytes([*b.get(at + 2)?, *b.get(at + 3)?]);
        if w == 0 || h == 0 {
            break;
        }
        let size =
            u32::from_le_bytes([*b.get(at + 4)?, *b.get(at + 5)?, *b.get(at + 6)?, 0]) as usize;
        let data = at + 7;
        b.get(data..data.checked_add(size)?)?;
        let (lzo, w) = (w & 0x8000 != 0, (w & 0x7FFF) as u32);
        let h = h as u32;
        if w <= max && h <= max && best.map(|x| w > x.0).unwrap_or(true) {
            best = Some((w, h, lzo, data, size));
        }
        at = data + size;
    }
    let (w, h, lzo, data, size) = best?;
    if wide16 {
        let need = (w * h * 2) as usize;
        // A 16-bit mip shorter than its pixels is LZSS-packed, with a 4-byte checksum after the stream.
        let raw = if size < need { lzss(&b[data..data + size], need)? } else { b[data..data + need].to_vec() };
        return Some(Image { width: w, height: h, rgba: sixteen(&raw, kind) });
    }
    let block = if dxt5 { 16 } else { 8 };
    let need = (w.div_ceil(4) * h.div_ceil(4)) as usize * block;
    let raw = if lzo {
        lzo1x(&b[data..data + size], need)?
    } else {
        b[data..data + size].to_vec()
    };
    if raw.len() < need {
        return None;
    }
    Some(Image {
        width: w,
        height: h,
        rgba: dxt(&raw, w, h, dxt5),
    })
}

fn sixteen(raw: &[u8], kind: u16) -> Vec<u8> {
    let s5 = |v: u16| ((v as u32 * 255 + 15) / 31) as u8;
    raw.chunks_exact(2)
        .flat_map(|px| {
            let v = u16::from_le_bytes([px[0], px[1]]);
            match kind {
                0x1555 => [s5((v >> 10) & 31), s5((v >> 5) & 31), s5(v & 31), if v & 0x8000 != 0 { 255 } else { 0 }],
                0x4444 => [((v >> 8) & 15) as u8 * 17, ((v >> 4) & 15) as u8 * 17, (v & 15) as u8 * 17, ((v >> 12) & 15) as u8 * 17],
                _ => [px[0], px[0], px[0], px[1]],
            }
        })
        .collect()
}

/// Bohemia's LZSS: a flag byte per 8 items, 1 a literal, 0 a 12-bit back offset and a 4-bit length + 3.
/// An offset before the start of the output stands for spaces.
fn lzss(src: &[u8], need: usize) -> Option<Vec<u8>> {
    let mut out: Vec<u8> = Vec::with_capacity(need);
    let mut i = 0usize;
    while out.len() < need {
        let flags = *src.get(i)?;
        i += 1;
        for bit in 0..8 {
            if out.len() >= need {
                break;
            }
            if flags & (1 << bit) != 0 {
                out.push(*src.get(i)?);
                i += 1;
            } else {
                let (b0, b1) = (*src.get(i)? as usize, *src.get(i + 1)? as usize);
                i += 2;
                let back = b0 | ((b1 & 0xF0) << 4);
                let mut pos = out.len() as isize - back as isize;
                for _ in 0..(b1 & 0x0F) + 3 {
                    if out.len() >= need {
                        break;
                    }
                    let v = if pos < 0 { b' ' } else { *out.get(pos as usize)? };
                    out.push(v);
                    pos += 1;
                }
            }
        }
    }
    Some(out)
}

fn rgb565(c: u16) -> [u8; 3] {
    let r = ((c >> 11) & 31) as u32;
    let g = ((c >> 5) & 63) as u32;
    let bl = (c & 31) as u32;
    [
        ((r * 255 + 15) / 31) as u8,
        ((g * 255 + 31) / 63) as u8,
        ((bl * 255 + 15) / 31) as u8,
    ]
}

fn dxt(raw: &[u8], w: u32, h: u32, dxt5: bool) -> Vec<u8> {
    let mut out = vec![0u8; (w * h * 4) as usize];
    let bw = w.div_ceil(4);
    let size = if dxt5 { 16 } else { 8 };
    for by in 0..h.div_ceil(4) {
        for bx in 0..bw {
            let o = ((by * bw + bx) as usize) * size;
            let blk = &raw[o..o + size];
            let (alpha, col) = if dxt5 {
                (Some(&blk[..8]), &blk[8..])
            } else {
                (None, blk)
            };
            let c0 = u16::from_le_bytes([col[0], col[1]]);
            let c1 = u16::from_le_bytes([col[2], col[3]]);
            let (a, bb) = (rgb565(c0), rgb565(c1));
            let mix = |x: u8, y: u8, wx: u32, wy: u32, d: u32| {
                ((x as u32 * wx + y as u32 * wy) / d) as u8
            };
            // DXT1 with c0 <= c1 is the three-colour mode: the fourth entry is transparent black.
            let four = c0 > c1 || dxt5;
            let pal: [[u8; 4]; 4] = [
                [a[0], a[1], a[2], 255],
                [bb[0], bb[1], bb[2], 255],
                if four {
                    [
                        mix(a[0], bb[0], 2, 1, 3),
                        mix(a[1], bb[1], 2, 1, 3),
                        mix(a[2], bb[2], 2, 1, 3),
                        255,
                    ]
                } else {
                    [
                        mix(a[0], bb[0], 1, 1, 2),
                        mix(a[1], bb[1], 1, 1, 2),
                        mix(a[2], bb[2], 1, 1, 2),
                        255,
                    ]
                },
                if four {
                    [
                        mix(a[0], bb[0], 1, 2, 3),
                        mix(a[1], bb[1], 1, 2, 3),
                        mix(a[2], bb[2], 1, 2, 3),
                        255,
                    ]
                } else {
                    [0, 0, 0, 0]
                },
            ];
            let bits = u32::from_le_bytes([col[4], col[5], col[6], col[7]]);
            let alphas: Option<[u8; 8]> = alpha.map(|al| {
                let (a0, a1) = (al[0] as u32, al[1] as u32);
                let mut t = [al[0], al[1], 0, 0, 0, 0, 0, 0];
                if a0 > a1 {
                    for i in 1..7u32 {
                        t[i as usize + 1] = (((7 - i) * a0 + i * a1) / 7) as u8;
                    }
                } else {
                    for i in 1..5u32 {
                        t[i as usize + 1] = (((5 - i) * a0 + i * a1) / 5) as u8;
                    }
                    t[6] = 0;
                    t[7] = 255;
                }
                t
            });
            let abits = alpha.map(|al| {
                al[2..8]
                    .iter()
                    .enumerate()
                    .fold(0u64, |acc, (i, &x)| acc | (x as u64) << (8 * i))
            });
            for py in 0..4 {
                for px in 0..4 {
                    let (x, y) = (bx * 4 + px, by * 4 + py);
                    if x >= w || y >= h {
                        continue;
                    }
                    let k = (py * 4 + px) as usize;
                    let mut p = pal[((bits >> (2 * k)) & 3) as usize];
                    if let (Some(t), Some(ab)) = (alphas, abits) {
                        p[3] = t[((ab >> (3 * k)) & 7) as usize];
                    }
                    let o = ((y * w + x) * 4) as usize;
                    out[o..o + 4].copy_from_slice(&p);
                }
            }
        }
    }
    out
}

/// LZO1X decompression with every read and back-reference bounds-checked.
pub fn lzo1x(src: &[u8], want: usize) -> Option<Vec<u8>> {
    let mut op: Vec<u8> = Vec::with_capacity(want);
    let mut ip = 0usize;
    let get = |ip: &mut usize| -> Option<usize> {
        let v = *src.get(*ip)? as usize;
        *ip += 1;
        Some(v)
    };
    let lit = |op: &mut Vec<u8>, ip: &mut usize, n: usize| -> Option<()> {
        op.extend_from_slice(src.get(*ip..*ip + n)?);
        *ip += n;
        (op.len() <= want).then_some(())
    };
    let zeros = |ip: &mut usize| -> Option<usize> {
        let st = *ip;
        while *src.get(*ip)? == 0 {
            *ip += 1;
        }
        let n = *ip - st;
        (n < 1 << 20).then_some(n * 255)
    };
    let copy = |op: &mut Vec<u8>, dist: usize, n: usize| -> Option<()> {
        let from = op.len().checked_sub(dist)?;
        if op.len() + n > want {
            return None;
        }
        for k in 0..n {
            let x = op[from + k];
            op.push(x);
        }
        Some(())
    };
    let mut state = 0usize;
    let mut next;
    let mut pending: Option<usize> = None;
    if *src.first()? > 17 {
        let t = get(&mut ip)? - 17;
        if t < 4 {
            pending = Some(t);
        } else {
            lit(&mut op, &mut ip, t)?;
            state = 4;
        }
    }
    loop {
        if let Some(n) = pending.take() {
            state = n;
            lit(&mut op, &mut ip, n)?;
        }
        let mut t = get(&mut ip)?;
        let (dist, len);
        if t < 16 {
            if state == 0 {
                if t == 0 {
                    t += zeros(&mut ip)? + 15 + get(&mut ip)?;
                }
                lit(&mut op, &mut ip, t + 3)?;
                state = 4;
                continue;
            } else if state != 4 {
                next = t & 3;
                dist = 1 + (t >> 2) + (get(&mut ip)? << 2);
                len = 2;
            } else {
                next = t & 3;
                dist = 1 + 0x0800 + (t >> 2) + (get(&mut ip)? << 2);
                len = 3;
            }
        } else if t >= 64 {
            next = t & 3;
            dist = 1 + ((t >> 2) & 7) + (get(&mut ip)? << 3);
            len = (t >> 5) + 1;
        } else if t >= 32 {
            let mut l = (t & 31) + 2;
            if l == 2 {
                l += zeros(&mut ip)? + 31 + get(&mut ip)?;
            }
            let v = get(&mut ip)? | (get(&mut ip)? << 8);
            dist = 1 + (v >> 2);
            next = v & 3;
            len = l;
        } else {
            let mut l = (t & 7) + 2;
            if l == 2 {
                l += zeros(&mut ip)? + 7 + get(&mut ip)?;
            }
            let v = get(&mut ip)? | (get(&mut ip)? << 8);
            let d = ((t & 8) << 11) + (v >> 2);
            if d == 0 {
                return (op.len() == want).then_some(op);
            }
            dist = d + 0x4000;
            next = v & 3;
            len = l;
        }
        copy(&mut op, dist, len)?;
        pending = Some(next);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn dxt1_paa_plain_and_lzo() {
        // One 4x4 DXT1 block: c0 red, c1 blue, every texel index 0 (red), then a stored LZO stream for it.
        let block = [0x00u8, 0xF8, 0x1F, 0x00, 0, 0, 0, 0];
        let mut paa = vec![0x01, 0xFF];
        paa.extend_from_slice(b"GGATCGVA");
        paa.extend_from_slice(&4u32.to_le_bytes());
        paa.extend_from_slice(&[1, 2, 3, 4]);
        paa.extend_from_slice(&0u16.to_le_bytes());
        paa.extend_from_slice(&4u16.to_le_bytes());
        paa.extend_from_slice(&4u16.to_le_bytes());
        paa.extend_from_slice(&[8, 0, 0]);
        paa.extend_from_slice(&block);
        paa.extend_from_slice(&[0, 0, 0, 0]);
        let img = decode(&paa, 256).unwrap();
        assert_eq!((img.width, img.height), (4, 4));
        assert_eq!(&img.rgba[..4], &[255, 0, 0, 255]);
        // LZO1X: a literal run of 8 bytes (first byte 17 + 8), then the end marker (0x11 0 0).
        let mut z = vec![17 + 8];
        z.extend_from_slice(&block);
        z.extend_from_slice(&[0x11, 0, 0]);
        assert_eq!(lzo1x(&z, 8).unwrap(), block.to_vec());
        assert!(
            lzo1x(&[0x11, 0, 0], 8).is_none(),
            "a stream shorter than announced is refused"
        );
        assert!(
            lzo1x(&[0x40, 0xff], 8).is_none(),
            "a back-reference before the start is refused"
        );
        assert!(
            decode(&[0x44, 0x44, 0, 0], 256).is_none(),
            "other formats: placeholder"
        );
    }
}
