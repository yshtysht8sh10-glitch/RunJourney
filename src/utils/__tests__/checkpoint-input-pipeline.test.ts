import { createMeasurementInputBuffer } from '@/services/measurement-input-buffer';
import { MeasurementSessions } from '@/services/measurement-sessions';
import { RunRepository } from '@/repositories/run-repository';
import { ingestLocationBatch } from '@/tasks/location-task';
import { resetNative } from '@/test/native-driver';
import type { MeasurementBinding } from '@/services/measurement-ownership';

jest.mock('@/utils/build', () => ({ isStandaloneTest: () => true }));
jest.mock('@/services/diagnostic-log', () => ({ diagnosticLog: jest.fn() }));
jest.mock('@/services/measurement-sessions', () => ({ measurementOwnershipAvailable: () => true,
  MeasurementSessions: { withBufferedInput: jest.fn() } }));
jest.mock('@/services/sensor-diagnostics', () => ({ SensorDiagnostics: { gps: jest.fn() } }));
jest.mock('@/services/voice-announcement', () => ({ VoiceAnnouncement: {
  updateState: jest.fn(), updateDistance: jest.fn(), updateRun: jest.fn(),
} }));
const start = 1800000000000;
const owner: MeasurementBinding = { sessionId: 'synthetic-checkpoint', purpose: 'running', databaseKey: 'runjourney.sqlite',
  generation: 1, profileVersion: 1, startedAt: start, status: 'ACTIVE' };
async function spinUntil(done: () => boolean) { for (let i = 0; i < 5000 && !done(); i++) await Promise.resolve(); expect(done()).toBe(true); }

test('slow durable checkpoint does not serialize each already-received GPS behind another full save', async () => {
  resetNative();
  await RunRepository.saveActiveRun({ id: owner.sessionId, startedAt: new Date(start).toISOString(), createdAt: '', updatedAt: '',
    points: [], events: [], distanceMeters: 0, features: { autoStop: true, break: true } });
  const queue = createMeasurementInputBuffer({ read: async () => owner, token: async () => `t-${Math.random()}`,
    acquire: async () => undefined, release: async () => undefined });
  jest.mocked(MeasurementSessions.withBufferedInput).mockImplementation((purpose, at, bytes, write, ...rest: [(() => Promise<void>)?]) =>
    queue.submit(purpose, owner, at, bytes, write, ...rest));
  const gates: (() => void)[] = []; let draining = false;
  const barrier = jest.spyOn(RunRepository, 'flushCheckpoint').mockImplementation(() => draining ? Promise.resolve() : new Promise(resolve => gates.push(resolve)));
  const send = (i: number) => ingestLocationBatch([{ timestamp: start + i * 1000, coords: {
    latitude: 35 + i * 3 / 111195, longitude: 139, accuracy: 5, speed: 3, altitude: null, altitudeAccuracy: null, heading: null } }], start + i * 1000, 'background');
  const tasks: Promise<unknown>[] = [];
  try {
    tasks.push(send(0)); await spinUntil(() => gates.length === 1);
    for (let i = 1; i < 6; i++) tasks.push(send(i));
    gates[0](); await spinUntil(() => gates.length >= 2);
    const run = await RunRepository.getActiveRun();
    expect(run?.diagnostics?.counts.GPS_OBS_COUNT).toBe(6);
    expect(queue.pendingCount).toBeGreaterThan(0); // Leases/receipts still wait for durable ACK.
  } finally {
    draining = true; gates.forEach(resolve => resolve()); await Promise.allSettled(tasks);
    barrier.mockRestore(); await RunRepository.flushCheckpoint(); await RunRepository.clearActiveRun();
  }
});
