//! Decodes the app's own logo PNGs (8-bit RGBA, not interlaced: the only form the repo's icons use).
//! Anything else is refused rather than guessed.

pub struct Image {
    pub width: u32,
    pub height: u32,
    pub rgba: Vec<u8>,
}

fn be32(b: &[u8]) -> u32 {
    u32::from_be_bytes([b[0], b[1], b[2], b[3]])
}

pub fn decode(bytes: &[u8]) -> Option<Image> {
    if bytes.len() < 8 || &bytes[..8] != b"\x89PNG\r\n\x1a\n" {
        return None;
    }
    let (mut i, mut w, mut h, mut idat) = (8usize, 0u32, 0u32, Vec::new());
    while i + 8 <= bytes.len() {
        let len = be32(&bytes[i..]) as usize;
        let kind = &bytes[i + 4..i + 8];
        let data = bytes.get(i + 8..i + 8 + len)?;
        match kind {
            b"IHDR" => {
                if len < 13 || data[8] != 8 || data[9] != 6 || data[12] != 0 {
                    return None;
                }
                w = be32(data);
                h = be32(&data[4..]);
                if w == 0 || h == 0 || w > 4096 || h > 4096 {
                    return None;
                }
            }
            // The size is known before any pixel data: an IDAT ahead of IHDR is refused, and the
            // compressed total may not exceed the image's raw size plus deflate's worst-case overhead
            // (a stored block costs 5 bytes per 64 KiB, plus the zlib header and checksum).
            b"IDAT" => {
                let need = (w as usize * 4 + 1) * h as usize;
                if w == 0 || idat.len() + data.len() > need + need / 1024 * 5 + 1024 {
                    return None;
                }
                idat.extend_from_slice(data)
            }
            b"IEND" => break,
            _ => {}
        }
        i += 12 + len;
    }
    let stride = w as usize * 4;
    // Inflate no further than the image needs: a 2 MB file of zeros would inflate to 2 GiB before
    // the size is looked at. A stream that wants more than (w*4+1)*h bytes is refused.
    let raw = miniz_oxide::inflate::decompress_to_vec_zlib_with_limit(&idat, (stride + 1) * h as usize).ok()?;
    if w == 0 || raw.len() != (stride + 1) * h as usize {
        return None;
    }
    let mut out = vec![0u8; stride * h as usize];
    for y in 0..h as usize {
        let f = raw[y * (stride + 1)];
        let src = &raw[y * (stride + 1) + 1..(y + 1) * (stride + 1)];
        for x in 0..stride {
            let a = if x >= 4 {
                out[y * stride + x - 4] as i32
            } else {
                0
            };
            let b = if y > 0 {
                out[(y - 1) * stride + x] as i32
            } else {
                0
            };
            let c = if x >= 4 && y > 0 {
                out[(y - 1) * stride + x - 4] as i32
            } else {
                0
            };
            let pred = match f {
                0 => 0,
                1 => a,
                2 => b,
                3 => (a + b) / 2,
                4 => {
                    let p = a + b - c;
                    let (pa, pb, pc) = ((p - a).abs(), (p - b).abs(), (p - c).abs());
                    if pa <= pb && pa <= pc {
                        a
                    } else if pb <= pc {
                        b
                    } else {
                        c
                    }
                }
                _ => return None,
            };
            out[y * stride + x] = (src[x] as i32 + pred) as u8;
        }
    }
    Some(Image {
        width: w,
        height: h,
        rgba: out,
    })
}

/// The EEM logo shipped with the app (assets/icon/eem-128.png, the same art as the Tauri app and the installer).
pub const LOGO_128: &[u8] = include_bytes!("../../../assets/icon/eem-128.png");

#[cfg(test)]
mod tests {
    #[test]
    fn decodes_the_logo() {
        let i = super::decode(super::LOGO_128).unwrap();
        assert_eq!((i.width, i.height, i.rgba.len()), (128, 128, 128 * 128 * 4));
        assert!(i.rgba.chunks(4).any(|p| p[3] == 255) && i.rgba.chunks(4).any(|p| p[0] > 200));
        assert!(super::decode(b"not a png").is_none());
    }

    fn chunk(out: &mut Vec<u8>, kind: &[u8], data: &[u8]) {
        out.extend_from_slice(&(data.len() as u32).to_be_bytes());
        out.extend_from_slice(kind);
        out.extend_from_slice(data);
        out.extend_from_slice(&[0, 0, 0, 0]); // CRC: not checked by decode()
    }
    fn png(w: u32, h: u32, raw: &[u8]) -> Vec<u8> {
        let mut p = b"\x89PNG\r\n\x1a\n".to_vec();
        let mut ihdr = w.to_be_bytes().to_vec();
        ihdr.extend_from_slice(&h.to_be_bytes());
        ihdr.extend_from_slice(&[8, 6, 0, 0, 0]);
        chunk(&mut p, b"IHDR", &ihdr);
        chunk(&mut p, b"IDAT", &miniz_oxide::deflate::compress_to_vec_zlib(raw, 10));
        chunk(&mut p, b"IEND", &[]);
        p
    }

    // A decompression bomb: a 1x1 RGBA image whose IDAT inflates to 64 MiB of zeros (about 64 KiB
    // on disk). The decoder needs 5 bytes, and the inflate must stop at the image's own size.
    #[test]
    fn refuses_an_idat_that_inflates_past_the_image() {
        let bomb = png(1, 1, &vec![0u8; 64 << 20]);
        assert!(bomb.len() < 1 << 20);
        assert!(super::decode(&bomb).is_none());
        // One byte too many is refused as well; the exact size still decodes.
        assert!(super::decode(&png(1, 1, &[0, 1, 2, 3, 4, 5])).is_none());
        let ok = super::decode(&png(1, 1, &[0, 10, 20, 30, 40])).unwrap();
        assert_eq!((ok.width, ok.height, ok.rgba), (1, 1, vec![10, 20, 30, 40]));
        // IDAT before any IHDR: no size to check against, refused.
        let mut p = b"\x89PNG\r\n\x1a\n".to_vec();
        chunk(&mut p, b"IDAT", &miniz_oxide::deflate::compress_to_vec_zlib(&[0; 5], 10));
        chunk(&mut p, b"IEND", &[]);
        assert!(super::decode(&p).is_none());
    }
}
