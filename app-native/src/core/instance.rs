//! One app per user: the first instance listens on a loopback port written to <EEM home>/app-native.instance;
//! a second start asks it to come to the front, then exits.
use super::paths;
use std::io::{Read, Write};
use std::net::{SocketAddr, TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Duration;

const HELLO: &[u8] = b"EEM-APP-SHOW\n";
const ACK: &[u8] = b"EEM-APP-OK\n";

pub fn file() -> PathBuf {
    paths::eem_home().join("app-native.instance")
}

/// True when another instance answered and was asked to show itself.
pub fn signal_existing() -> bool {
    signal_at(&file())
}

fn signal_at(file: &Path) -> bool {
    let Some(port) = paths::read_text(file).and_then(|t| t.trim().parse::<u16>().ok()) else {
        return false;
    };
    let addr = SocketAddr::from(([127, 0, 0, 1], port));
    let Ok(mut s) = TcpStream::connect_timeout(&addr, Duration::from_millis(400)) else {
        return false;
    };
    let _ = s.set_read_timeout(Some(Duration::from_millis(800)));
    if s.write_all(HELLO).is_err() {
        return false;
    }
    let mut buf = [0u8; 16];
    let n = s.read(&mut buf).unwrap_or(0);
    &buf[..n] == ACK
}

/// Listen for later starts; `on_show` runs on the listener thread each time one asks.
pub fn listen(on_show: impl Fn() + Send + 'static) -> Option<Arc<AtomicBool>> {
    listen_at(&file(), on_show)
}

fn listen_at(file: &Path, on_show: impl Fn() + Send + 'static) -> Option<Arc<AtomicBool>> {
    let l = TcpListener::bind(("127.0.0.1", 0)).ok()?;
    let port = l.local_addr().ok()?.port();
    if let Some(d) = file.parent() {
        let _ = std::fs::create_dir_all(d);
    }
    paths::write_atomic(file, port.to_string().as_bytes()).ok()?;
    let flag = Arc::new(AtomicBool::new(false));
    let f2 = flag.clone();
    std::thread::Builder::new()
        .name("eem-instance".into())
        .spawn(move || {
            for s in l.incoming().flatten() {
                let mut s = s;
                let _ = s.set_read_timeout(Some(Duration::from_millis(500)));
                let mut buf = [0u8; 32];
                let n = s.read(&mut buf).unwrap_or(0);
                if &buf[..n] == HELLO {
                    // Raised before the answer: whoever reads ACK may look at the flag at once.
                    f2.store(true, Ordering::SeqCst);
                    let _ = s.write_all(ACK);
                    on_show();
                }
            }
        })
        .ok()?;
    Some(flag)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn second_start_reaches_the_first() {
        let dir = std::env::temp_dir().join(format!(
            "eem-native-inst-{}",
            crate::core::sys::random_hex(4)
        ));
        // Its own file, not EEM_HOME: the process environment is shared with every test running beside it.
        let f = dir.join("app-native.instance");
        assert!(!signal_at(&f), "nobody listening yet");
        let flag = listen_at(&f, || {}).expect("listen");
        assert!(signal_at(&f));
        assert!(flag.load(Ordering::SeqCst));
        let _ = std::fs::remove_dir_all(&dir);
    }
}
