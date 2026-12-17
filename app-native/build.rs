use std::path::{Path, PathBuf};

fn main() {
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("..");
    let ver = version(&root);
    resources(&root, &ver);
}

// The app shows the release it belongs to: version.json "launcher" (the one file every EEM version lives in).
fn version(root: &Path) -> String {
    let file = root.join("version.json");
    println!("cargo:rerun-if-changed={}", file.display());
    let text = std::fs::read_to_string(&file).unwrap_or_default();
    let mut ver = String::new();
    if let Some(i) = text.find("\"launcher\"") {
        let rest = &text[i + 10..];
        if let Some(q1) = rest.find('"') {
            let rest = &rest[q1 + 1..];
            if let Some(q2) = rest.find('"') {
                ver = rest[..q2].to_string();
            }
        }
    }
    if ver.is_empty() || !ver.chars().all(|c| c.is_ascii_digit() || c == '.') {
        ver = std::env::var("CARGO_PKG_VERSION").unwrap_or_default();
    }
    println!("cargo:rustc-env=EEM_VERSION={}", ver);
    ver
}

/// One node of a VS_VERSIONINFO tree: wLength, wValueLength, wType, the UTF-16 key, padding, the value,
/// then the children, each starting on a 4-byte boundary. Built from the start of the resource, so the
/// boundaries inside a node are the absolute ones.
fn ver_node(key: &str, value: &[u8], value_len: u16, text: bool, children: &[Vec<u8>]) -> Vec<u8> {
    let mut n: Vec<u8> = vec![0, 0];
    n.extend_from_slice(&value_len.to_le_bytes());
    n.extend_from_slice(&(text as u16).to_le_bytes());
    for u in key.encode_utf16().chain(std::iter::once(0)) {
        n.extend_from_slice(&u.to_le_bytes());
    }
    while n.len() % 4 != 0 {
        n.push(0);
    }
    n.extend_from_slice(value);
    for c in children {
        while n.len() % 4 != 0 {
            n.push(0);
        }
        n.extend_from_slice(c);
    }
    let len = n.len() as u16;
    n[0..2].copy_from_slice(&len.to_le_bytes());
    n
}

/// VS_VERSIONINFO for version.json's "launcher" version. The game's extension picks the newest EEM.exe on
/// the PC by its FileVersion (bestAppExe), and tools/workshop.cjs refuses a bin\EEM.exe whose
/// FileVersion / ProductVersion differ from version.json: without this block the app reads as version 0,
/// and any older EEM.exe installed on the PC would be preferred to it.
fn version_info(ver: &str) -> Vec<u8> {
    let mut p = [0u16; 4];
    for (i, x) in ver.split('.').take(4).enumerate() {
        p[i] = x.parse().unwrap_or(0);
    }
    let ms = ((p[0] as u32) << 16) | p[1] as u32;
    let ls = ((p[2] as u32) << 16) | p[3] as u32;
    let mut fixed: Vec<u8> = Vec::new();
    for d in [0xFEEF04BDu32, 0x0001_0000, ms, ls, ms, ls, 0x3F, 0, 0x0004_0004, 1, 0, 0, 0] {
        fixed.extend_from_slice(&d.to_le_bytes());
    }
    let s = |k: &str, v: &str| {
        let mut val: Vec<u8> = Vec::new();
        for u in v.encode_utf16().chain(std::iter::once(0)) {
            val.extend_from_slice(&u.to_le_bytes());
        }
        ver_node(k, &val, (v.encode_utf16().count() + 1) as u16, true, &[])
    };
    let table = ver_node(
        "040904B0",
        &[],
        0,
        true,
        &[
            s("CompanyName", "EEM"),
            s("FileDescription", "EEM"),
            s("FileVersion", ver),
            s("InternalName", "EEM"),
            s("OriginalFilename", "EEM.exe"),
            s("ProductName", "EEM - Eden Editor Multiplayer"),
            s("ProductVersion", ver),
        ],
    );
    let strings = ver_node("StringFileInfo", &[], 0, true, &[table]);
    let var = ver_node("Translation", &0x04B0_0409u32.to_le_bytes(), 4, false, &[]);
    let vars = ver_node("VarFileInfo", &[], 0, true, &[var]);
    ver_node("VS_VERSION_INFO", &fixed, fixed.len() as u16, false, &[strings, vars])
}

// The EEM icon (assets/icon/eem.ico) and the version block, as the executable's resources, written as a
// .res the MSVC linker reads.
fn resources(root: &Path, ver: &str) {
    let ico = root.join("assets").join("icon").join("eem.ico");
    println!("cargo:rerun-if-changed={}", ico.display());
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() != Ok("windows")
        || std::env::var("CARGO_CFG_TARGET_ENV").as_deref() != Ok("msvc")
    {
        return;
    }
    let Ok(b) = std::fs::read(&ico) else { return };
    if b.len() < 6 || b[2] != 1 {
        return;
    }
    let n = u16::from_le_bytes([b[4], b[5]]) as usize;
    let mut res: Vec<u8> = Vec::new();
    let entry = |res: &mut Vec<u8>, kind: u16, id: u16, flags: u16, data: &[u8]| {
        res.extend_from_slice(&(data.len() as u32).to_le_bytes());
        res.extend_from_slice(&32u32.to_le_bytes());
        res.extend_from_slice(&[0xff, 0xff]);
        res.extend_from_slice(&kind.to_le_bytes());
        res.extend_from_slice(&[0xff, 0xff]);
        res.extend_from_slice(&id.to_le_bytes());
        res.extend_from_slice(&0u32.to_le_bytes());
        res.extend_from_slice(&flags.to_le_bytes());
        res.extend_from_slice(&0x0409u16.to_le_bytes());
        res.extend_from_slice(&0u32.to_le_bytes());
        res.extend_from_slice(&0u32.to_le_bytes());
        res.extend_from_slice(data);
        while res.len() % 4 != 0 {
            res.push(0);
        }
    };
    res.extend_from_slice(&[0, 0, 0, 0, 32, 0, 0, 0, 0xff, 0xff, 0, 0, 0xff, 0xff, 0, 0]);
    res.extend_from_slice(&[0u8; 16]);
    let mut group = vec![0u8, 0, 1, 0];
    group.extend_from_slice(&(n as u16).to_le_bytes());
    for i in 0..n {
        let d = &b[6 + 16 * i..6 + 16 * (i + 1)];
        let size = u32::from_le_bytes([d[8], d[9], d[10], d[11]]) as usize;
        let off = u32::from_le_bytes([d[12], d[13], d[14], d[15]]) as usize;
        let Some(img) = b.get(off..off + size) else {
            return;
        };
        entry(&mut res, 3, (i + 1) as u16, 0x1010, img);
        group.extend_from_slice(&d[..12]);
        group.extend_from_slice(&((i + 1) as u16).to_le_bytes());
    }
    entry(&mut res, 14, 1, 0x1030, &group);
    entry(&mut res, 16, 1, 0x0030, &version_info(ver));
    let dest = PathBuf::from(std::env::var("OUT_DIR").unwrap()).join("eem-icon.res");
    std::fs::write(&dest, res).unwrap();
    println!("cargo:rustc-link-arg-bins={}", dest.display());
}
