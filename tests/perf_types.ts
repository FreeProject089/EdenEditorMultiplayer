// Shape shared by tests/perf_replay.ts and its callers (type only, no runtime).
export interface ReplayResultShape {
  entities: number; moves: number; opsTotal: number;
  submitMs: number; convergeMs: number; opsPerSec: number;
  latencyP50Ms: number; latencyP95Ms: number; latencyMaxMs: number;
  converged: boolean; peerApplied: number; rejected: number;
}
