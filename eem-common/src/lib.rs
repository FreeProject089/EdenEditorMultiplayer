//! The modules here are the server's own files (server-rs/src), compiled a second time for the app,
//! so both sides parse and hash with the same code. They must stay free of `crate::` references.
#![allow(dead_code, clippy::all)]

#[path = "../../server-rs/src/json.rs"]
pub mod json;

#[path = "../../server-rs/src/crypto.rs"]
pub mod crypto;

/// The problem report bundle (schema eem-report/2): scrub rules, RPT trimming, the zip, the builder.
/// Owned here, not by the server: docs/dev/diagnostics.md.
pub mod report;

/// Archive entry names checked against what Windows makes of them (device names, case, dots).
pub mod names;

/// Outside text cleaned for one line on screen: no control, bidi or invisible characters.
pub mod text;
