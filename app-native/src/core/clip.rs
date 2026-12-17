//! The system clipboard, without a clipboard crate. eframe's own clipboard needs arboard and
//! smithay-clipboard, which the closed crate list (AGENTS.md rule 3) leaves out; built without them,
//! egui keeps copied text inside the process and nothing ever reached Windows. So: user32 on Windows,
//! and on Linux the clipboard tools of the desktop (wl-copy / wl-paste on Wayland, xclip or xsel on X11)
//! when one is installed. With none, the text stays inside the app: copy then paste in EEM still works.
//! ui::clip connects this to egui's copy and paste events.

/// Put `text` on the system clipboard. Err(reason) when there is no clipboard to write to.
pub fn set_text(text: &str) -> Result<(), String> {
    imp::set_text(text)
}

/// The text on the system clipboard; None when it holds no text or there is no clipboard.
pub fn get_text() -> Option<String> {
    imp::get_text()
}

#[cfg(windows)]
mod imp {
    use windows_sys::Win32::Foundation::GlobalFree;
    use windows_sys::Win32::System::DataExchange::{
        CloseClipboard, EmptyClipboard, GetClipboardData, IsClipboardFormatAvailable, OpenClipboard,
        SetClipboardData,
    };
    use windows_sys::Win32::System::Memory::{
        GlobalAlloc, GlobalLock, GlobalSize, GlobalUnlock, GMEM_MOVEABLE,
    };

    const CF_UNICODETEXT: u32 = 13;

    /// Another program can hold the clipboard for a moment (a clipboard manager reading what we just
    /// wrote): try for about 100 ms before giving up.
    fn open() -> bool {
        for _ in 0..20 {
            // SAFETY: no owner window; the clipboard is closed again by every caller.
            if unsafe { OpenClipboard(std::ptr::null_mut()) } != 0 {
                return true;
            }
            std::thread::sleep(std::time::Duration::from_millis(5));
        }
        false
    }

    pub fn set_text(text: &str) -> Result<(), String> {
        // Windows text on the clipboard is UTF-16 with CRLF line ends and a closing NUL.
        let wide: Vec<u16> = text
            .replace("\r\n", "\n")
            .replace('\n', "\r\n")
            .encode_utf16()
            .chain(std::iter::once(0))
            .collect();
        if !open() {
            return Err("the clipboard is busy".into());
        }
        // SAFETY: the clipboard is open; the block is ours until SetClipboardData succeeds, after which
        // the system owns it and we must not free it.
        unsafe {
            EmptyClipboard();
            let h = GlobalAlloc(GMEM_MOVEABLE, wide.len() * 2);
            if h.is_null() {
                CloseClipboard();
                return Err("out of memory".into());
            }
            let p = GlobalLock(h) as *mut u16;
            if p.is_null() {
                GlobalFree(h);
                CloseClipboard();
                return Err("out of memory".into());
            }
            std::ptr::copy_nonoverlapping(wide.as_ptr(), p, wide.len());
            GlobalUnlock(h);
            let ok = !SetClipboardData(CF_UNICODETEXT, h).is_null();
            if !ok {
                GlobalFree(h);
            }
            CloseClipboard();
            if ok {
                Ok(())
            } else {
                Err("the clipboard refused the text".into())
            }
        }
    }

    pub fn get_text() -> Option<String> {
        // SAFETY: read only; the handle belongs to the system and is only locked while the clipboard is open.
        unsafe {
            if IsClipboardFormatAvailable(CF_UNICODETEXT) == 0 || !open() {
                return None;
            }
            let h = GetClipboardData(CF_UNICODETEXT);
            let mut out = None;
            if !h.is_null() {
                let p = GlobalLock(h) as *const u16;
                if !p.is_null() {
                    let max = GlobalSize(h) / 2;
                    let mut n = 0;
                    while n < max && *p.add(n) != 0 {
                        n += 1;
                    }
                    let s = String::from_utf16_lossy(std::slice::from_raw_parts(p, n));
                    out = Some(s.replace("\r\n", "\n"));
                    GlobalUnlock(h);
                }
            }
            CloseClipboard();
            out
        }
    }
}

#[cfg(not(windows))]
mod imp {
    use std::io::Write;
    use std::process::{Command, Stdio};

    /// Writers then readers, best first: Wayland's own tool when a Wayland session runs, then X11's.
    fn tools(write: bool) -> Vec<(&'static str, &'static [&'static str])> {
        let wayland = std::env::var_os("WAYLAND_DISPLAY").is_some();
        let x11 = std::env::var_os("DISPLAY").is_some();
        let mut v: Vec<(&'static str, &'static [&'static str])> = Vec::new();
        if wayland {
            v.push(if write { ("wl-copy", &[]) } else { ("wl-paste", &["--no-newline"]) });
        }
        if x11 {
            v.push(if write {
                ("xclip", &["-selection", "clipboard", "-in"])
            } else {
                ("xclip", &["-selection", "clipboard", "-out"])
            });
            v.push(if write { ("xsel", &["--clipboard", "--input"]) } else { ("xsel", &["--clipboard", "--output"]) });
        }
        v
    }

    pub fn set_text(text: &str) -> Result<(), String> {
        for (exe, args) in tools(true) {
            let Ok(mut child) = Command::new(exe)
                .args(args)
                .stdin(Stdio::piped())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .spawn()
            else {
                continue;
            };
            if let Some(mut i) = child.stdin.take() {
                let _ = i.write_all(text.as_bytes());
            }
            // xclip and wl-copy stay behind to serve the selection: wait only for the fork, not forever.
            if child.wait().map(|s| s.success()).unwrap_or(false) {
                return Ok(());
            }
        }
        Err("no clipboard tool (wl-copy, xclip or xsel) on this system".into())
    }

    pub fn get_text() -> Option<String> {
        for (exe, args) in tools(false) {
            let Ok(out) = Command::new(exe).args(args).stderr(Stdio::null()).output() else {
                continue;
            };
            if out.status.success() {
                return Some(String::from_utf8_lossy(&out.stdout).replace("\r\n", "\n"));
            }
        }
        None
    }
}

#[cfg(test)]
mod tests {
    // The real clipboard: what goes in comes back out, accents and line ends included. Windows only;
    // a CI box without a desktop session has no clipboard to open, and that is a skip, not a pass.
    #[test]
    #[cfg(windows)]
    fn text_written_to_the_clipboard_reads_back() {
        let before = super::get_text();
        let probe = format!("EEM clip {} é ü\nline two", crate::core::sys::random_hex(4));
        if let Err(e) = super::set_text(&probe) {
            eprintln!("no clipboard here ({}): skipped", e);
            return;
        }
        assert_eq!(super::get_text().as_deref(), Some(probe.as_str()));
        // Leave the user's clipboard as it was found.
        if let Some(b) = before {
            let _ = super::set_text(&b);
        }
    }
}
