// Pure helpers for tools/build_installer.cjs: the environment and toolchain used when
// BetterInstaller's engine has to be rebuilt. No process is spawned here, so it is unit-tested
// (tools/bi_env.test.cjs) without a Rust toolchain.
//
// Measured on a low-memory PC: a default `cargo build --release` ran out of memory or crashed
// rustc. One job, no LTO and 16 codegen units is what built. EEM_BI_FULL_BUILD=1 opts out.

/** The three low-memory variables, or {} when the caller asked for cargo's defaults. */
function lowMemEnv(env) {
  if (env && env.EEM_BI_FULL_BUILD) return {};
  return { CARGO_BUILD_JOBS: '1', CARGO_PROFILE_RELEASE_LTO: 'false', CARGO_PROFILE_RELEASE_CODEGEN_UNITS: '16' };
}

/** Full env for the cargo child. An explicit value already in `env` wins over the low-memory default. */
function cargoEnv(env, icon) {
  return Object.assign({}, lowMemEnv(env), env, { BI_ICON: icon });
}

/** Numeric toolchains out of `rustup toolchain list`, newest first ("1.98.1-x86_64-pc-windows-msvc (default)" -> "1.98.1"). */
function parseToolchains(text) {
  const seen = new Set();
  for (const line of String(text || '').split(/\r?\n/)) {
    const m = /^(\d+)\.(\d+)\.(\d+)(?:-|\s|$)/.exec(line.trim());
    if (m) seen.add(m.slice(1, 4).join('.'));
  }
  const key = (v) => v.split('.').map(Number);
  return [...seen].sort((a, b) => { const x = key(a), y = key(b); return (y[0] - x[0]) || (y[1] - x[1]) || (y[2] - x[2]); });
}

/**
 * The `+toolchain` argument list ([] = cargo's own default).
 * EEM_BI_TOOLCHAIN wins (with or without the leading +); else the newest installed numeric toolchain for
 * which works(version) is true; else [].
 */
function pickToolchain(env, listText, works) {
  const forced = env && env.EEM_BI_TOOLCHAIN;
  if (forced) return [forced.startsWith('+') ? forced : '+' + forced];
  for (const v of parseToolchains(listText)) if (!works || works(v)) return ['+' + v];
  return [];
}

/** A hint when cargo's output looks like an out-of-memory or a compiler crash; '' otherwise. */
function failureHint(output) {
  const s = String(output || '');
  if (/out of memory|memory allocation of \d+ bytes failed|STATUS_STACK_BUFFER_OVERRUN|STATUS_ACCESS_VIOLATION|SIGKILL|SIGSEGV|rustc (?:exited|was killed)|process didn't exit successfully.*(?:0xc0000409|0xc0000005|signal: 9)|internal compiler error|ICE|could not compile `[^`]*`.*(?:signal|exit code: 0xc)/i.test(s)) {
    return 'The build ran out of memory or rustc crashed. Close other programs (browsers, Arma) and retry; keep the defaults (1 job, no LTO, 16 codegen units); '
      + 'if rustc itself crashed, try another toolchain with EEM_BI_TOOLCHAIN=1.98.1 (rustup toolchain install 1.98.1).';
  }
  return '';
}

module.exports = { lowMemEnv, cargoEnv, parseToolchains, pickToolchain, failureHint };
