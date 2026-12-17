//! The only platform calls the standard library does not offer: operating-system randomness on
//! Windows, and a stop request on SIGINT / SIGTERM (Unix) or Ctrl+C / Ctrl+Break / console close
//! (Windows). This is the one module where `unsafe` is allowed.
#![allow(unsafe_code)]

use std::sync::atomic::{AtomicBool, Ordering};

static STOP: AtomicBool = AtomicBool::new(false);

/// True once a stop signal arrived.
pub fn stop_requested() -> bool {
    STOP.load(Ordering::SeqCst)
}

pub fn request_stop() {
    STOP.store(true, Ordering::SeqCst);
}

/// Fill `buf` from the operating system's CSPRNG. Panics when none is available: a server must not
/// mint tokens from anything weaker.
pub fn random_bytes(buf: &mut [u8]) {
    imp::fill(buf)
}

pub fn install_stop_handlers() {
    imp::install();
}

#[cfg(unix)]
mod imp {
    use std::io::Read;

    pub fn fill(buf: &mut [u8]) {
        let mut f = std::fs::File::open("/dev/urandom").expect("/dev/urandom is required");
        f.read_exact(buf).expect("/dev/urandom read failed");
    }

    extern "C" {
        fn signal(signum: i32, handler: usize) -> usize;
    }

    extern "C" fn on_signal(_sig: i32) {
        // Only an atomic store: async-signal-safe.
        super::STOP.store(true, std::sync::atomic::Ordering::SeqCst);
    }

    pub fn install() {
        const SIGINT: i32 = 2;
        const SIGTERM: i32 = 15;
        let h = on_signal as extern "C" fn(i32) as usize;
        // SAFETY: `on_signal` only performs an atomic store, which is async-signal-safe.
        unsafe {
            signal(SIGINT, h);
            signal(SIGTERM, h);
        }
    }
}

#[cfg(windows)]
mod imp {
    use std::ffi::c_void;

    #[link(name = "bcrypt")]
    extern "system" {
        fn BCryptGenRandom(alg: *mut c_void, buf: *mut u8, len: u32, flags: u32) -> i32;
    }
    #[link(name = "kernel32")]
    extern "system" {
        fn SetConsoleCtrlHandler(handler: Option<unsafe extern "system" fn(u32) -> i32>, add: i32) -> i32;
        fn GetCurrentProcess() -> *mut c_void;
        fn K32GetProcessMemoryInfo(process: *mut c_void, counters: *mut MemCounters, cb: u32) -> i32;
    }

    /// PROCESS_MEMORY_COUNTERS.
    #[repr(C)]
    #[derive(Default)]
    struct MemCounters {
        cb: u32,
        page_faults: u32,
        peak_working_set: usize,
        working_set: usize,
        quota_peak_paged: usize,
        quota_paged: usize,
        quota_peak_non_paged: usize,
        quota_non_paged: usize,
        pagefile: usize,
        peak_pagefile: usize,
    }

    pub fn rss() -> Option<u64> {
        let mut c = MemCounters { cb: std::mem::size_of::<MemCounters>() as u32, ..Default::default() };
        // SAFETY: the pseudo handle of the current process and a counters struct of the declared size.
        let ok = unsafe { K32GetProcessMemoryInfo(GetCurrentProcess(), &mut c, c.cb) };
        (ok != 0).then_some(c.working_set as u64)
    }

    const BCRYPT_USE_SYSTEM_PREFERRED_RNG: u32 = 2;

    pub fn fill(buf: &mut [u8]) {
        for chunk in buf.chunks_mut(u32::MAX as usize) {
            // SAFETY: the pointer and length describe a live, writable buffer; a null algorithm
            // handle is valid with BCRYPT_USE_SYSTEM_PREFERRED_RNG.
            let st = unsafe { BCryptGenRandom(std::ptr::null_mut(), chunk.as_mut_ptr(), chunk.len() as u32, BCRYPT_USE_SYSTEM_PREFERRED_RNG) };
            assert!(st == 0, "BCryptGenRandom failed: {st:#x}");
        }
    }

    unsafe extern "system" fn on_ctrl(_kind: u32) -> i32 {
        super::STOP.store(true, std::sync::atomic::Ordering::SeqCst);
        // Returning lets Windows kill the process, and on console close it allows about 5 s
        // anyway. So wait here (4 s at most) for main to say the graceful stop is done.
        for _ in 0..40 {
            if super::STOPPED.load(std::sync::atomic::Ordering::SeqCst) {
                break;
            }
            std::thread::sleep(std::time::Duration::from_millis(100));
        }
        1
    }

    pub fn install() {
        // SAFETY: registering a handler function with the signature the API expects.
        unsafe {
            SetConsoleCtrlHandler(Some(on_ctrl), 1);
        }
    }
}

/// Resident memory of this process in bytes, when the platform says.
pub fn rss_bytes() -> Option<u64> {
    #[cfg(windows)]
    {
        imp::rss()
    }
    #[cfg(target_os = "linux")]
    {
        let t = std::fs::read_to_string("/proc/self/status").ok()?;
        let line = t.lines().find(|l| l.starts_with("VmRSS:"))?;
        let kb: u64 = line.split_whitespace().nth(1)?.parse().ok()?;
        Some(kb * 1024)
    }
    #[cfg(not(any(windows, target_os = "linux")))]
    {
        None
    }
}

/// The address other machines on the LAN reach this one by: the source address the OS picks
/// for an outside route. Connecting a UDP socket sends nothing, and 192.0.2.1 is a documentation
/// address (TEST-NET-1) that no network routes anyway. None when the machine has no route out.
pub fn lan_ip() -> Option<std::net::IpAddr> {
    let u = std::net::UdpSocket::bind("0.0.0.0:0").ok()?;
    u.connect("192.0.2.1:9").ok()?;
    let ip = u.local_addr().ok()?.ip();
    (!ip.is_loopback() && !ip.is_unspecified()).then_some(ip)
}

/// Set by the main thread once the graceful stop finished (Windows console close waits on it).
pub static STOPPED: AtomicBool = AtomicBool::new(false);

pub fn random_hex(n: usize) -> String {
    let mut b = vec![0u8; n];
    random_bytes(&mut b);
    crate::crypto::hex(&b)
}

#[cfg(test)]
mod tests {
    #[test]
    fn randomness_differs() {
        let a = super::random_hex(32);
        let b = super::random_hex(32);
        assert_eq!(a.len(), 64);
        assert_ne!(a, b);
    }
}
