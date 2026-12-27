import fs from 'node:fs';
import native from '../../../modules/run-announcer';
import type { PacePeriodicSnapshot } from '@/domain/pace-periodic';
import { GpsSimulator } from '@/test/gps-simulator';
import { GpsBatchReplay, type ReplayBatch } from '@/test/gps-batch-replay';
import { ingestLocationBatch } from '@/tasks/location-task';
import { RunRepository } from '@/repositories/run-repository';
import { VoiceAnnouncement } from '@/services/voice-announcement';
import { createPaceWorkout, DEFAULT_PACE_SETTINGS } from '@/domain/pace-workout';
import { resetNative } from '@/test/native-driver';
import { database } from '@/repositories/database';
import type { ActiveRun } from '@/types/run';

jest.mock('@/utils/build', () => ({ isStandaloneTest: () => true }));
jest.mock('@/services/diagnostic-log', () => ({ diagnosticLog: jest.fn() }));
jest.mock('../../../modules/run-announcer', () => ({ __esModule: true, default: {
  pacePeriodicVersion: () => 1, pacePeriodicState: jest.fn(), notifyBatch: jest.fn(), updateDistance: jest.fn(), stop: jest.fn(),
} }));
const start = 1800000000000;
let clock = start;
let cursor: { acceptedThrough: number; activeFromMs: number } | undefined;
let snapshots: PacePeriodicSnapshot[];
beforeEach(() => {
  resetNative(); cursor = undefined; snapshots = []; clock = start; jest.clearAllMocks();
  jest.spyOn(Date, 'now').mockImplementation(() => clock);
  jest.mocked(native.pacePeriodicState!).mockImplementation(() => JSON.stringify(cursor ?? null));
  jest.mocked(native.notifyBatch!).mockImplementation(text => {
    const batch = JSON.parse(text);
    if (batch.paceSchedule?.enabled && !cursor) cursor = { acceptedThrough: 0, activeFromMs: start };
    for (const notice of batch.notices) {
      const snapshot = notice.data?.pacePeriodicSnapshot;
      if (!snapshot) continue;
      expect(notice.expiresAt).toBe(Number.MAX_SAFE_INTEGER);
      expect(snapshot.slot).toBe(cursor!.acceptedThrough + 1);
      snapshots.push(snapshot); cursor!.acceptedThrough = snapshot.slot;
    }
  });
});
afterEach(() => jest.restoreAllMocks());

test('receive-order replay enters the real adapter/SQL and current fixed-period PACE contract', async () => {
  const minutes = Number(process.env.RUNJOURNEY_SIM_MINUTES ?? 6);
  expect(Number.isInteger(minutes) && minutes >= 6 && minutes <= 180).toBe(true);
  const cpuStart = performance.now();
  const sim = new GpsSimulator(Number(process.env.RUNJOURNEY_SIM_SEED ?? 49), start), batches: ReplayBatch[] = [];
  for (let sec = 0; sec <= minutes * 60; sec++) {
    const locations = sim.step();
    if (locations.length) batches.push({ receivedAt: sim.now, appState: sec % 90 < 30 ? 'active' : 'background', locations });
  }
  const inputBefore = JSON.stringify(batches), replay = new GpsBatchReplay(batches, start);
  const run: ActiveRun = { id: 'PC-REPLAY-ONLY', startedAt: new Date(start).toISOString(), createdAt: '', updatedAt: '', points: [],
    distanceMeters: 0, events: [], features: { autoStop: true, break: true },
    paceWorkout: createPaceWorkout({ ...DEFAULT_PACE_SETTINGS, enabled: true, voice: true, voiceIntervalSec: 60 }, start) };
  await RunRepository.saveActiveRun(run); await VoiceAnnouncement.started(run);
  let batch: ReplayBatch | undefined;
  while ((batch = replay.step())) { clock = replay.now; await ingestLocationBatch(batch.locations, clock, batch.appState); }
  await RunRepository.flushCheckpoint();
  const saved = await RunRepository.finishActiveRun(new Date(clock).toISOString());
  expect(saved?.points.length).toBeGreaterThan(60);
  await expect((await database()).list(true).then(rows => rows.map(row => row.id))).resolves.toEqual([run.id]);
  expect(snapshots.length).toBeGreaterThanOrEqual(minutes - 1);
  expect(new Set(snapshots.map(s => s.slot)).size).toBe(snapshots.length);
  for (const s of snapshots) { expect(s.startAt).toBe(start + (s.slot - 1) * 60000); expect(s.endAt).toBe(start + s.slot * 60000); }
  expect(snapshots.some(s => s.quality === 'READY')).toBe(true);
  expect(snapshots.every(s => s.cumulativeNumeric)).toBe(true);
  expect(snapshots.filter(s => s.intervalNumeric).length / snapshots.length).toBeGreaterThan(.95);
  expect(JSON.stringify(batches)).toBe(inputBefore);
  if (process.env.RUNJOURNEY_SIM_REPORT) fs.writeFileSync(process.env.RUNJOURNEY_SIM_REPORT, JSON.stringify({
    seed: sim.seed, virtualMinutes: minutes, realMs: performance.now() - cpuStart,
    inputs: batches.reduce((n, b) => n + b.locations.length, 0), savedPoints: saved!.points.length,
    transitions: saved!.events?.map(e => ({ state: e.state, at: e.timestamp, confirmedAt: e.confirmedAt })),
    numeric: { slots: snapshots.length, interval: snapshots.filter(s => s.intervalNumeric).length,
      cumulative: snapshots.filter(s => s.cumulativeNumeric).length },
    snapshots, limitations: ['Synthetic GPS and background AppState, not physical screen OFF/Doze.',
      'PC SQLite and fake Native receipt/ACK; no real TTS start, completion, Bluetooth or audibility.',
      'This receive-order scenario does not inject the separate 95-minute scenario\'s 6-second storage stalls.'],
  }, null, 2), { flag: 'wx' });
}, 180000);

test('replay preserves duplicate/reversed fix order, pause clock and input ownership', () => {
  const sim = new GpsSimulator(3, start), fixes = [sim.step()[0], sim.step()[0]];
  const batch: ReplayBatch = { receivedAt: start + 5000, appState: 'background', locations: [fixes[1], fixes[0], fixes[0]] };
  const replay = new GpsBatchReplay([batch], start);
  replay.paused = true; expect(replay.step()).toBeUndefined(); expect(replay.now).toBe(start);
  replay.paused = false; const result = replay.step()!;
  expect(result.locations.map(p => p.timestamp)).toEqual(batch.locations.map(p => p.timestamp));
  result.locations[0].coords.latitude = 0; expect(batch.locations[0].coords.latitude).not.toBe(0);
  expect(replay.step()).toBeUndefined();
  expect(() => new GpsBatchReplay([{ ...batch, receivedAt: start - 1 }], start)).toThrow('REPLAY_INPUT_LIMIT_OR_CLOCK');
});
