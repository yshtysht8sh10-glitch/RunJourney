import { createMeasurementInputBuffer } from '@/services/measurement-input-buffer';
import { LatestCheckpoint } from '@/repositories/latest-checkpoint';
import type { MeasurementBinding } from '@/services/measurement-ownership';

// Control/durability model only: separate GPS/SQLite replay covers numeric
// calculations. No native GPS, real disk, TTS, screen state or device history.
async function scenario(purpose: 'running' | 'cycling', grouped: boolean) {
  jest.useFakeTimers(); jest.setSystemTime(1800000000000);
  const start = Date.now();
  const owner: MeasurementBinding = { sessionId: `synthetic-${purpose}`, purpose,
    databaseKey: purpose === 'running' ? 'runjourney.sqlite' : 'runjourney-cycling.sqlite',
    startedAt: start, generation: 1, profileVersion: 1, status: 'ACTIVE' };
  let durable = -1, scheduled = -1, saves = 0, rejected = 0, maxWaitMs = 0, ticket = 0;
  const required = new Map<number, number>(), unexpected: unknown[] = [];
  const applied: number[] = [], jobs: Promise<unknown>[] = [];
  const checkpoint = new LatestCheckpoint<number>(async value => {
    saves++; await new Promise<void>(resolve => setTimeout(resolve, 7000)); durable = value;
  }, error => { throw error; });
  const commit = () => checkpoint.flush();
  const queue = createMeasurementInputBuffer({ read: async () => owner,
    token: async () => `ticket-${++ticket}`, acquire: async () => undefined, release: async () => undefined }, { report: () => undefined });
  for (let elapsed = 0, slot = 0; elapsed <= 180 * 60000; elapsed += 2000, slot++) {
    const receivedAt = Date.now(), index = slot;
    const work = async () => {
      maxWaitMs = Math.max(maxWaitMs, Date.now() - receivedAt); applied.push(index);
      // Two-second callbacks; persist every third callback (six seconds).
      if (index % 3 === 0) { scheduled = index; checkpoint.schedule(index); }
      required.set(index, scheduled);
      if (!grouped) await commit();
      return index;
    };
    jobs.push(queue.submit(purpose, owner, receivedAt, 100, work, grouped ? commit : undefined)
      .then(value => { if (value !== null) expect(durable).toBeGreaterThanOrEqual(required.get(value)!); })
      .catch(error => { if (String(error).includes('容量')) rejected++; else unexpected.push(error); }));
    await jest.advanceTimersByTimeAsync(2000);
  }
  const atEnd = { applied: applied.length, pending: queue.pendingCount, rejected, maxWaitMs, saves };
  queue.requestStop(purpose); await jest.runAllTimersAsync(); await Promise.all(jobs); await checkpoint.flush();
  expect(new Set(applied).size).toBe(applied.length);
  expect(unexpected).toEqual([]);
  const result = { atEnd, finalApplied: applied.length, finalRejected: rejected, finalPending: queue.pendingCount, saves };
  jest.useRealTimers(); return result;
}

test.each(['running', 'cycling'] as const)('%s 180-minute slow-checkpoint model: bounded live work and durable receipts', async purpose => {
  const before = await scenario(purpose, false), after = await scenario(purpose, true);
  expect(before.atEnd.maxWaitMs).toBeGreaterThan(60000);
  expect(after.atEnd.maxWaitMs).toBeLessThanOrEqual(20000);
  expect(after.finalApplied).toBe(5401); expect(after.finalRejected).toBe(0); expect(after.finalPending).toBe(0);
  expect(after.saves).toBeLessThan(before.saves);
  console.info(JSON.stringify({ scenario: 'SYNTHETIC_CONTROL_ONLY', minutes: 180, purpose, before, after }));
}, 120000);
