import type { ActiveRun } from '@/types/run';

export type SavePerformanceRow = {
  schema: 1; activityCode: number; sequence: number; clockOriginWallAt: number; wallAt: number; monoAt: number;
  totalMs: number; phaseSumMs: number; unattributedMs: number; outcome: number; skipped: number;
  gpsPoints: number; events: number; elapsedMs: number; acceptedGpsTotal: number; acceptedGpsTotalKnown: number;
  phases: Record<string, number>; details: Record<string, number>; context: Record<string, number>;
};
export class SaveDraftTrace {
  private phaseName = 'setup'; private phaseAt: number; readonly monoAt: number;
  readonly phases: Record<string, number> = {}; readonly details: Record<string, number> = {};
  private lastAt: number;
  diagnosticsFailed = false;
  constructor(private now: () => number, private base: Omit<SavePerformanceRow, 'totalMs'|'phaseSumMs'|'unattributedMs'|'outcome'|'phases'|'details'>) {
    this.monoAt = this.phaseAt = this.lastAt = base.monoAt;
  }
  private clock() {
    try { const at = this.now(); if (Number.isFinite(at) && at >= this.lastAt) return this.lastAt = at; } catch { /* diagnostic clock */ }
    this.details.clockFaults = (this.details.clockFaults ?? 0) + 1; return this.lastAt;
  }
  phase(name: string) {
    const at = this.clock(); this.phases[this.phaseName] = (this.phases[this.phaseName] ?? 0) + Math.max(0, at - this.phaseAt);
    this.phaseName = name; this.phaseAt = at;
  }
  sync<T>(name: string, action: () => T): T {
    const start = this.clock(); try { return action(); } finally { this.detail(name, this.clock() - start); }
  }
  async sql<T>(name: string, action: () => Promise<T>): Promise<T> {
    const start = this.clock(); try { return await action(); } finally {
      this.detail(name, this.clock() - start); this.detail(name + 'Calls', 1);
    }
  }
  private detail(name: string, value: number) { this.details[name] = (this.details[name] ?? 0) + Math.max(0, value); }
  finish(failed: boolean, context: Record<string, number>): SavePerformanceRow {
    this.phase('finished');
    const totalMs = this.phaseAt - this.monoAt, phaseSumMs = Object.values(this.phases).reduce((a,b) => a+b,0);
    return { ...this.base, context, totalMs, phaseSumMs, unattributedMs: totalMs - phaseSumMs,
      outcome: failed ? 1 : this.diagnosticsFailed ? 2 : 0, phases: this.phases, details: this.details };
  }
}
export function createSaveDraftProfiler(options: {
  now: () => number; wallNow: () => number; emit: (runId: string, row: SavePerformanceRow) => void;
  context?: (run: ActiveRun) => Record<string, number>; intervalMs?: number; activityCode?: number;
}) {
  let lastRun = '', lastAt = -Infinity, sequence = 0, skipped = 0;
  const origin = options.wallNow();
  return {
    start(run: ActiveRun) {
      const at = options.now();
      if (lastRun !== run.id) { lastRun = run.id; lastAt = -Infinity; skipped = 0; }
      if (!Number.isFinite(at) || at - lastAt < (options.intervalMs ?? 10000)) { skipped++; return; }
      lastAt = at;
      const trace = new SaveDraftTrace(options.now, { schema: 1, activityCode: options.activityCode ?? 0, sequence: ++sequence, clockOriginWallAt: origin,
        wallAt: options.wallNow(), monoAt: at, skipped, gpsPoints: run.points.length, events: run.events?.length ?? 0,
        elapsedMs: Math.max(0, options.wallNow() - Date.parse(run.startedAt)), acceptedGpsTotal: run.diagnostics?.counts.GPS_OBS_COUNT ?? 0,
        acceptedGpsTotalKnown: run.diagnostics?.counts.GPS_OBS_COUNT === undefined ? 0 : 1,
        context: {} });
      skipped = 0; return trace;
    },
    finish(run: ActiveRun, trace: SaveDraftTrace, failed: boolean) {
      // Telemetry failures cannot change a save result. Context is an end-time
      // observation, not a claim that all current receipts belong to this snapshot.
      try { const row = trace.finish(failed, {}); row.context = options.context?.(run) ?? {}; options.emit(run.id, row); } catch { /* advisory */ }
    },
  };
}
export type SaveDraftProfiler = ReturnType<typeof createSaveDraftProfiler>;
