import type { MeasurementBinding } from './measurement-ownership';
import type { MeasurementPurpose } from '@/domain/measurement-profile';

type Port = {
  read(): Promise<MeasurementBinding | null>;
  token(owner: MeasurementBinding): Promise<string>;
  acquire(owner: MeasurementBinding, token: string): Promise<void>;
  release(owner: MeasurementBinding, token: string): Promise<void>;
};
type Entry = { purpose: MeasurementPurpose; receivedAt: number; bytes: number; submitted: number;
  owner: MeasurementBinding | null; token?: string; acquired: boolean; written: boolean;
  commit?: () => Promise<void>; commitSettled: boolean; applied: boolean;
  rawGpsPoints?: number;
  reported?: string;
  write(owner: MeasurementBinding): Promise<unknown>; value?: unknown; error?: unknown;
  resolve(value: unknown): void; reject(error: unknown): void };
const key = (b: MeasurementBinding) => JSON.stringify([b.purpose, b.sessionId, b.startedAt, b.generation, b.databaseKey]);

/** Process-local GPS FIFO, not a history store. Admission/release failures may be
 * retried; an executed observation callback is NEVER replayed. No raw GPS in logs.
 * Process death can lose this bounded RAM buffer; durable ownership stays fenced.
 */
export function createMeasurementInputBuffer(port: Port, options: {
  now?: () => number; retryMs?: number; maxAgeMs?: number; maxBytes?: number; maxEntries?: number;
  report?: (reason: string, count: number) => void;
} = {}) {
  const now = options.now ?? Date.now, pending: Entry[] = [];
  const report = options.report ?? ((reason, count) => console.warn('GPS input retention', { reason, count }));
  let bytes = 0, running = false, timer: ReturnType<typeof setTimeout> | null = null;
  let activeBatch: { owner: MeasurementBinding; receipts: number; rawGpsPoints?: number } | undefined;
  const closed = new Set<string>();
  const stopping = new Set<MeasurementPurpose>();
  const idle: (() => void)[] = [];
  const remove = (entry: Entry) => { pending.shift(); bytes -= entry.bytes; };
  const cancel = (entry: Entry, reason: string) => { report(reason, 1); remove(entry); entry.resolve(null); };
  async function apply(e: Entry, expected?: MeasurementBinding): Promise<boolean> {
    if (!e.acquired && !e.written) {
      const active = e.token ? e.owner : await port.read();
      if (!active || active.purpose !== e.purpose || !e.token && active.status !== 'ACTIVE'
        || active.startedAt > e.receivedAt || e.owner && key(e.owner) !== key(active)
        || expected && key(expected) !== key(active)) return false;
      e.owner ??= active;
      e.token ??= await port.token(e.owner);
      await port.acquire(e.owner, e.token); e.acquired = true;
    }
    if (!e.written) {
      // A callback can advance RAM even when it fails: never replay it.
      e.written = true;
      try { e.value = await e.write(e.owner!); }
      catch (error) { e.error = error; report('WRITE_FAILED', 1); }
      finally { e.applied = true; }
    }
    return true;
  }
  async function pump() {
    if (running) return;
    running = true;
    try {
      while (pending.length) {
        const e = pending[0];
        try {
          if (!await apply(e)) { cancel(e, 'BINDING_CHANGED'); continue; }
          if (e.commit && !e.commitSettled) {
            const group = [e];
            // Apply already-admitted FIFO observations before waiting on disk.
            // Each keeps its own Native receipt. Only identical fixed-store
            // barriers can share a cumulative checkpoint; never cross owners.
            for (const next of pending.slice(1, 32)) {
              if (next.purpose !== e.purpose || next.commit !== e.commit || next.written
                || next.owner && key(next.owner) !== key(e.owner!)) break;
              try { if (!await apply(next, e.owner!)) break; }
              catch { break; } // Retain a possibly admitted ticket for normal retry.
              group.push(next);
            }
            activeBatch = { owner: e.owner!, receipts: group.length,
              rawGpsPoints: group.every(member => member.rawGpsPoints !== undefined) ? group.reduce((n, member) => n + member.rawGpsPoints!, 0) : undefined };
            try { await e.commit(); }
            catch (error) {
              for (const member of group) member.error ??= error;
              report('WRITE_FAILED', group.length);
            } finally { activeBatch = undefined; }
            // Settled is not success: errors reject callers after release. The
            // repository retains its latest RAM/checkpoint for STOP/retry.
            for (const member of group) member.commitSettled = true;
            if (group.length > 1) report('CHECKPOINT_BATCH', group.length);
          }
          await port.release(e.owner!, e.token!);
          remove(e);
          if (e.error) e.reject(e.error); else e.resolve(e.value);
        } catch (error) {
          // A different durable owner proves this ticket cannot still fence the
          // old session. Do not let a lost old ACK block the new session's FIFO.
          // If this read also fails, retain the receipt and retry conservatively.
          let superseded = false;
          try { const active = await port.read(); superseded = !!e.owner && (!active || key(active) !== key(e.owner)); }
          catch { /* No evidence of a new owner: keep the old input/receipt. */ }
          if (superseded) {
            report(e.written ? 'RELEASE_SUPERSEDED' : 'BINDING_CHANGED', 1); remove(e);
            // Storage already performed is retained, but do not deliver an old
            // snapshot to voice/auto-goal callbacks belonging to the new owner.
            if (e.error) e.reject(e.error); else e.resolve(null);
            continue;
          }
          const expired = now() - e.submitted >= (options.maxAgeMs ?? 60000);
          if (expired && !e.token) {
            report('ADMISSION_EXPIRED', 1);
            remove(e); e.reject(error); continue;
          }
          // Once a ticket may have reached Native, keep it retryable. Forgetting
          // its receipt on timeout would strand a durable lease permanently.
          const reason = expired ? 'CONTROL_UNCONFIRMED' : e.written ? 'RELEASE_RETRY' : 'ADMISSION_RETRY';
          if (e.reported !== reason) { report(reason, pending.length); e.reported = reason; }
          timer = setTimeout(() => { timer = null; void pump(); }, options.retryMs ?? 1000);
          break;
        }
      }
    } finally {
      running = false;
      if (!pending.length) idle.splice(0).forEach(resolve => resolve());
    }
  }
  return {
    submit<T>(purpose: MeasurementPurpose, owner: MeasurementBinding | null, receivedAt: number, size: number,
      write: (fixed: MeasurementBinding) => Promise<T>, commit?: () => Promise<void>, rawGpsPoints?: number): Promise<T | null> {
      if (stopping.has(purpose) || owner && closed.has(key(owner))) { report('STOP_REQUESTED', 1); return Promise.resolve(null); }
      if (!Number.isFinite(receivedAt) || !Number.isFinite(size) || size < 0
        || pending.length >= (options.maxEntries ?? 128) || bytes + size > (options.maxBytes ?? 1048576)) {
        report('CAPACITY_REJECTED', 1); return Promise.reject(Error('GPS保留容量を超えました。診断ログを確認してください'));
      }
      return new Promise<T | null>((resolve, reject) => {
        pending.push({ purpose, owner, receivedAt, bytes: size, submitted: now(), acquired: false, written: false, commit, commitSettled: false, applied: false, rawGpsPoints,
          write, resolve: value => resolve(value as T | null), reject }); bytes += size;
        if (!timer) void pump();
      });
    },
    async close(owner: MeasurementBinding) {
      closed.add(key(owner));
      if (closed.size > 16) closed.delete(closed.values().next().value!);
      if (!pending.length) return;
      await new Promise<void>((resolve, reject) => {
        const timeout = setTimeout(() => { const index = idle.indexOf(done); if (index >= 0) idle.splice(index, 1);
          reject(Error('受信済みGPSの保存待ちです。終了を再試行してください')); }, 5000);
        const done = () => { clearTimeout(timeout); resolve(); }; idle.push(done);
      });
    },
    requestStop(purpose: MeasurementPurpose) { stopping.add(purpose); },
    reopen(owner: MeasurementBinding) { closed.delete(key(owner)); stopping.delete(owner.purpose); },
    get pendingCount() { return pending.length; },
    performanceContext(purpose: MeasurementPurpose, sessionId: string, startedAt: number): Record<string, number> {
      const matches = (b: MeasurementBinding) => b.purpose === purpose && b.sessionId === sessionId && b.startedAt === startedAt;
      const entries = pending.filter(e => e.purpose === purpose && (!e.owner || matches(e.owner)));
      const batch = activeBatch && matches(activeBatch.owner) ? activeBatch : undefined;
      return { pendingReceipts: entries.length, unappliedReceipts: entries.filter(e => !e.applied).length,
        ...(batch ? { batchReceipts: batch.receipts, ...(batch.rawGpsPoints !== undefined ? { rawGpsPoints: batch.rawGpsPoints } : {}) } : {}) };
    },
    hasUnappliedInput(purpose: MeasurementPurpose, sessionId: string, startedAt: number) {
      return pending.some(e => !e.applied && e.purpose === purpose
        && (!e.owner || e.owner.sessionId === sessionId && e.owner.startedAt === startedAt));
    },
  };
}
