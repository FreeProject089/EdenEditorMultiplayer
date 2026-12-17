'use strict';
// The one deadline policy of the suite. Every wait for the server (a frame, a revision, a start, a
// sweep) is written with the time it needs on an idle machine, and goes through scaled(): on a busy
// machine tests/run.ts measures how far behind the machine runs and hands each file a factor in
// EEM_TEST_TIME_SCALE (1 when idle, up to MAX_SCALE). A wait on a real signal still returns as soon
// as the signal comes, so the factor only lengthens the time before a missing answer is called a
// failure; it never slows a passing test. Sleeps that give the server time to do something are not
// scaled: they are replaced by waits on what the server does.

/** The largest factor run.ts hands out: past it the machine is too busy for any time limit to mean much. */
const MAX_SCALE = 4;

function readScale(): number {
  const n = Number(process.env.EEM_TEST_TIME_SCALE);
  return Number.isFinite(n) && n >= 1 ? Math.min(MAX_SCALE, n) : 1;
}

const SCALE = readScale();

/** `ms` as this run's machine needs it. */
function scaled(ms: number): number { return Math.round(ms * SCALE); }

module.exports = { scaled, SCALE, MAX_SCALE };
