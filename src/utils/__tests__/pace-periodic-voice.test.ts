import native from '../../../modules/run-announcer';
import { VoiceAnnouncement } from '@/services/voice-announcement';
import { RunRepository } from '@/repositories/run-repository';
import { createPaceWorkout, DEFAULT_PACE_SETTINGS } from '@/domain/pace-workout';
import { ActiveRun } from '@/types/run';
import { Platform } from 'react-native';
import { resetNative } from '@/test/native-driver';
import { MeasurementSessions } from '@/services/measurement-sessions';
import { ClockSettingsRepository } from '@/repositories/clock-settings';

jest.mock('../../../modules/run-announcer', () => ({ __esModule: true, default: {
  pacePeriodicVersion: jest.fn(() => 1), pacePeriodicState: jest.fn(),
  start: jest.fn(), updateClock: jest.fn(), updateDistance: jest.fn(),
  stop: jest.fn(), notifyBatch: jest.fn(), voiceLog: jest.fn(() => '[]'),
} }));
const periodicNative = native as typeof native & { pacePeriodicState: jest.Mock; pacePeriodicVersion: jest.Mock };
let next = 0;
const start = 1000000;
function run(): ActiveRun {
  const r: ActiveRun = { id: `fixed-${++next}`, startedAt: new Date(start).toISOString(), createdAt: '', updatedAt: '', distanceMeters: 0,
    features: { autoStop: false, break: true }, events: [], points: [],
    paceWorkout: createPaceWorkout({ ...DEFAULT_PACE_SETTINGS, enabled: true, voice: true, voiceIntervalSec: 60 }, start) };
  r.points = Array.from({ length: 31 }, (_, i) => ({ timestamp: start + i * 5000, latitude: 35 + i * 15 / 111195, longitude: 139, accuracy: 5 }));
  r.paceWorkout!.notice = { key: 'old-status', at: start + 60000, goal: false, message: 'old state warning' };
  return r;
}
function batches() { return jest.mocked(native.notifyBatch!).mock.calls.map(([json]) => JSON.parse(json)); }
function paceNotices() { return batches().flatMap(b => b.notices).filter(n => n.type === 'PACE_WARNING'); }
beforeEach(() => {
  resetNative(); jest.replaceProperty(Platform, 'OS', 'android'); jest.clearAllMocks();
  periodicNative.pacePeriodicVersion.mockReturnValue(1);
  periodicNative.pacePeriodicState.mockReturnValue(JSON.stringify({ acceptedThrough: 0, activeFromMs: start }));
  jest.spyOn(Date, 'now').mockReturnValue(start + 120000);
  jest.spyOn(RunRepository, 'getRecentObservations').mockResolvedValue([]);
});
afterEach(() => jest.restoreAllMocks());

test('late processed state keeps its source time but receives a fresh delivery deadline', async () => {
  const r = run(); r.features!.autoStop = true;
  r.events = [{ state: 'AUTO_STOP', source: 'sensor', timestamp: start + 30000, confirmedAt: start + 35000 }];
  await VoiceAnnouncement.updateRun(r);
  const notice = batches().flatMap(b => b.notices).find(n => n.type === 'AUTO_STOP_CONFIRMED');
  expect(notice).toMatchObject({ generatedAt: start + 120000, scheduledAt: start + 35000,
    expiresAt: start + 135000, data: { eventIndex: 0, sourceAt: start + 35000 } });
});

test('cold evaluation never renews a historical kilometer lap deadline', async () => {
  const r = run(); jest.mocked(Date.now).mockReturnValue(start + 600000);
  r.points = Array.from({ length: 121 }, (_, i) => ({ timestamp: start + i * 5000,
    latitude: 35 + i * 15 / 111195, longitude: 139, accuracy: 5 }));
  r.distanceMeters = 1800;
  await VoiceAnnouncement.updateRun(r);
  const notice = batches().flatMap(b => b.notices).find(n => n.type === 'KILOMETER_LAP');
  expect(notice).toBeDefined(); expect(notice.expiresAt).toBeLessThanOrEqual(notice.scheduledAt + 30000);
  expect(notice.expiresAt).toBeLessThan(Date.now());
});

test('live coordinator forwards pending input so control backlog is not sealed as GPS absence', async () => {
  const r = run(); const all = r.points; r.features!.autoStop = true;
  r.points = all.filter(p => p.timestamp <= start + 50000);
  const pending = jest.spyOn(MeasurementSessions, 'hasUnappliedInput').mockReturnValue(true);
  await VoiceAnnouncement.updateRun(r);
  expect(pending).toHaveBeenCalledWith('running', r.id, start); expect(paceNotices()).toHaveLength(0);
  pending.mockReturnValue(false); r.points = all.filter(p => p.timestamp <= start + 80000);
  await VoiceAnnouncement.updateRun(r);
  expect(paceNotices()[0].data.pacePeriodicSnapshot.intervalNumeric).toBe(true);
});

test('an older in-flight snapshot cannot seal a slot after the input queue has drained', async () => {
  const old = run(); const all = old.points; old.features!.autoStop = true;
  old.points = all.filter(p => p.timestamp <= start + 50000);
  const fresh = { ...old, points: all.filter(p => p.timestamp <= start + 80000) };
  const pending = jest.spyOn(MeasurementSessions, 'hasUnappliedInput').mockReturnValue(true);
  const latest = jest.spyOn(RunRepository, 'latestObservationPoint').mockReturnValue(old.points.at(-1)!);
  const settings = await ClockSettingsRepository.get(); let release!: (v: typeof settings) => void; let waiting = false;
  const gate = new Promise<typeof settings>(resolve => { release = resolve; });
  jest.spyOn(ClockSettingsRepository, 'get').mockImplementationOnce(() => { waiting = true; return gate; });
  const first = VoiceAnnouncement.updateRun(old);
  for (let i = 0; i < 1000 && !waiting; i++) await Promise.resolve();
  expect(waiting).toBe(true);
  pending.mockReturnValue(false); latest.mockReturnValue(fresh.points.at(-1)!);
  const second = VoiceAnnouncement.updateRun(fresh); release(settings); await Promise.all([first, second]);
  expect(paceNotices()).toHaveLength(1);
  expect(paceNotices()[0].data.pacePeriodicSnapshot.distanceMeters).toBeCloseTo(180, 1);
  expect(paceNotices()[0].data.pacePeriodicSnapshot.intervalNumeric).toBe(true);
});

test('capable Native receives fixed snapshots, schedule and no legacy duplicate/TTL', async () => {
  const r = run(); await VoiceAnnouncement.updateRun(r);
  expect(paceNotices()).toHaveLength(2);
  expect(paceNotices()[0]).toMatchObject({ scheduledAt: start + 60000, expiresAt: Number.MAX_SAFE_INTEGER,
    data: { pacePeriodicSnapshot: { slot: 1, startAt: start, endAt: start + 60000, quality: 'READY' } } });
  expect(paceNotices().some(n => n.message === 'old state warning')).toBe(false);
  expect(batches().at(-1).paceSchedule).toMatchObject({ runId: r.id, startedAt: start, intervalMs: 60000, enabled: true });
});

test('first-use handshake submits schedule but never reconstructs historical slots without an epoch', async () => {
  periodicNative.pacePeriodicState.mockReturnValue('null');
  await VoiceAnnouncement.updateRun(run());
  expect(paceNotices()).toHaveLength(0);
  expect(batches().at(-1).paceSchedule.enabled).toBe(true);
});

test('bridge failure leaves same immutable slot IDs eligible for retry; ACK suppresses them', async () => {
  const r = run(); const before = JSON.stringify(r);
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  jest.mocked(native.notifyBatch!).mockImplementationOnce(() => { throw Error('bridge failed'); });
  await VoiceAnnouncement.updateRun(r);
  const attempted = paceNotices().map(n => n.id);
  jest.mocked(native.notifyBatch!).mockClear();
  await VoiceAnnouncement.updateRun(r);
  expect(paceNotices().map(n => n.id)).toEqual(attempted);
  periodicNative.pacePeriodicState.mockReturnValue(JSON.stringify({ acceptedThrough: 2, activeFromMs: start }));
  jest.mocked(native.notifyBatch!).mockClear();
  await VoiceAnnouncement.updateRun(r);
  expect(paceNotices()).toHaveLength(0);
  expect(JSON.stringify(r)).toBe(before);
});

test('voice OFF is forwarded even when ordinary periodic and clock settings are disabled', async () => {
  const r = run(); r.paceWorkout!.voice = false;
  await VoiceAnnouncement.updateRun(r);
  expect(paceNotices()).toHaveLength(0);
  expect(batches().at(-1).paceSchedule.enabled).toBe(false);
});

test('state-only path sends the schedule first and does not perform numeric interval calculations', async () => {
  const r = run(); await VoiceAnnouncement.updateState(r);
  expect(paceNotices()).toHaveLength(0);
  expect(batches().at(-1).paceSchedule.enabled).toBe(true);
  await VoiceAnnouncement.updateRun(r);
  expect(paceNotices()).toHaveLength(2);
});

test('RUN end suppresses all old periodic callbacks without changing RUN data', async () => {
  const r = run(); VoiceAnnouncement.stop(r.id);
  await VoiceAnnouncement.updateRun(r);
  expect(paceNotices()).toHaveLength(0);
});

test('PACE-only restoration starts the shared heartbeat and disabling 5-minute speech does not stop it', async () => {
  const r = run();
  await VoiceAnnouncement.restore(r);
  expect(native.start).toHaveBeenCalledWith(start, 300000);
  expect(native.stop).not.toHaveBeenCalled();
  await VoiceAnnouncement.setEnabled(false, r);
  expect(native.stop).not.toHaveBeenCalled();
  // Drain the fire-and-forget start callback before this test's mocks reset.
  await VoiceAnnouncement.updateRun(r);
});
