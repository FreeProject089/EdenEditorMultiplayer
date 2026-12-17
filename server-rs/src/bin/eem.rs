//! `eem`: the command line (src/cli.rs), as its own small binary.
#![deny(unsafe_code)]

#[path = "../cli.rs"]
mod cli;
#[allow(dead_code)]
#[path = "../json.rs"]
mod json;

fn main() {
    let argv: Vec<String> = std::env::args().skip(1).collect();
    std::process::exit(cli::run(&argv));
}
