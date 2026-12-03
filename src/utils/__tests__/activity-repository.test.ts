/// <reference types="node" />
import { DatabaseSync } from 'node:sqlite';
import { createActivityRepository } from '@/repositories/activity-repository';
import { SqliteStore, type SqlConnection } from '@/repositories/sqlite-store';
import { RUNNING_PROFILE, CYCLING_PROFILE, GENERIC_PROFILE } from '@/domain/measurement-profile';
import { diagnosticLog } from '@/services/diagnostic-log';
jest.mock('@/services/diagnostic-log', () => ({ diagnosticLog: jest.fn() }));
const start = 1800000000000;
function fixture(profile = RUNNING_PROFILE) {
  const native = new DatabaseSync(':memory:'); let failing = false;
  const connection: SqlConnection = {
    execAsync: async sql => { native.exec(sql); },
    runAsync: async (sql, ...params) => { if (failing && sql.startsWith('INSERT INTO gps_points')) throw Error('synthetic disk failure'); return native.prepare(sql).run(...params); },
    getAllAsync: async <T,>(sql: string, ...params: (string | number | null)[]) => native.prepare(sql).all(...params) as T[],
  };
  const store = new SqliteStore(connection, profile.distance);
  return { native, store, repository: createActivityRepository(async () => store, { profile }), fail: (value: boolean) => { failing = value; } };
}
const seed = () => ({ id: 'same-id', startedAt: new Date(start).toISOString(), createdAt: new Date(start).toISOString(),
  updatedAt: new Date(start).toISOString(), distanceMeters: 0, points: [], events: [], features: { autoStop: false, break: true } });
const raws = (meters: number) => [0, 5].map(second => ({ timestamp: start + second * 1000, receivedAt: start + second * 1000,
  latitude: 35 + second * meters / 111195, longitude: 139, accuracy: 5, speed: meters }));
test('same-ID fixed-store repository instances isolate RAM, final save, settings and trash', async () => {
  const a = fixture(), b = fixture();
  try {
    await a.repository.saveActiveRun(seed()); await b.repository.saveActiveRun(seed());
    await Promise.all([a.repository.appendActiveObservations(raws(3)), b.repository.appendActiveObservations(raws(4))]);
    await Promise.all([a.repository.flushCheckpoint(), b.repository.flushCheckpoint()]);
    const beforeB = JSON.stringify(await b.store.snapshot());
    expect((await a.repository.getActiveRun())?.points).not.toEqual((await b.repository.getActiveRun())?.points);
    await a.repository.prepareFinish(new Date(start + 6000).toISOString());
    await a.repository.finishActiveRun(new Date(start + 6000).toISOString());
    await a.store.setSetting('same-key', 'a'); await a.repository.moveToTrash('same-id');
    expect(JSON.stringify(await b.store.snapshot())).toBe(beforeB);
    expect((await b.repository.getActiveRun())?.endedAt).toBeUndefined();
    expect(await b.store.getSetting('same-key')).toBeNull();
  } finally { a.native.close(); b.native.close(); }
});
test('one instance checkpoint failure retains its RAM and does not block another store', async () => {
  const a = fixture(), b = fixture();
  try {
    await a.repository.saveActiveRun(seed()); await b.repository.saveActiveRun(seed()); a.fail(true);
    await a.repository.appendActiveObservations(raws(3));
    await expect(a.repository.flushCheckpoint()).rejects.toThrow('synthetic disk failure');
    await b.repository.appendActiveObservations(raws(4)); await b.repository.flushCheckpoint();
    expect((await b.store.getDraft())?.points).toHaveLength(2);
    expect((await a.repository.getActiveRun())?.points).toHaveLength(2);
    a.fail(false); await a.repository.flushCheckpoint(); expect((await a.store.getDraft())?.points).toHaveLength(2);
  } finally { a.native.close(); b.native.close(); }
});
test('profile applies to live and final distances while Running retains its original speed cap', async () => {
  const running = fixture(), cycling = fixture(CYCLING_PROFILE);
  try {
    for (const f of [running, cycling]) {
      await f.repository.createActiveRun(seed());
      await f.repository.appendActiveObservations(raws(20)); await f.repository.flushCheckpoint();
      await f.repository.prepareFinish(new Date(start + 6000).toISOString());
      await f.repository.finishActiveRun(new Date(start + 6000).toISOString());
    }
    expect((await running.store.getRun('same-id'))?.distanceMeters).toBe(0);
    expect((await cycling.store.getRun('same-id'))?.distanceMeters).toBeCloseTo(100, 0);
    expect((await cycling.store.summaries())[0].effective_distance).toBeCloseTo(100, 0);
  } finally { running.native.close(); cycling.native.close(); }
});
test('create is atomic within a fixed store and generic never opens a history store', async () => {
  const f = fixture();
  try {
    const results = await Promise.allSettled([f.repository.createActiveRun(seed()), f.repository.createActiveRun({ ...seed(), id: 'competing' })]);
    expect(results.map(r => r.status)).toEqual(['fulfilled', 'rejected']);
    expect((await f.repository.getActiveRun())?.id).toBe('same-id');
    const open = jest.fn(); expect(() => createActivityRepository(open, { profile: GENERIC_PROFILE })).toThrow('保存できません');
    expect(open).not.toHaveBeenCalled();
  } finally { f.native.close(); }
});
test('cold persisted drafts are validated before STOP, points, transition or diagnostic writes', async () => {
  const f = fixture();
  try {
    await f.store.saveDraft(seed()); const original = JSON.stringify(await f.store.snapshot());
    const repository = createActivityRepository(async () => f.store, { validateActive: () => { throw Error('unsupported active metadata'); } });
    await expect(repository.prepareFinish(new Date(start + 6000).toISOString())).rejects.toThrow('unsupported active');
    await expect(repository.appendActivePoints(raws(3))).rejects.toThrow('unsupported active');
    await expect(repository.transition('BREAK', start + 6000)).rejects.toThrow('unsupported active');
    await expect(repository.finishActiveRun(new Date(start + 6000).toISOString())).rejects.toThrow('unsupported active');
    await expect(repository.diagnosticError()).rejects.toThrow('unsupported active');
    const snapshot = await f.store.snapshot();
    expect(() => repository.restoreSnapshot(snapshot)).toThrow('unsupported active');
    await expect(repository.clearActiveRun()).rejects.toThrow('unsupported active');
    expect(JSON.stringify(await f.store.snapshot())).toBe(original);
  } finally { f.native.close(); }
});
test('repository without a diagnostic journal does not add Native pipeline/checkpoint traffic', async () => {
  const f = fixture(CYCLING_PROFILE); jest.mocked(diagnosticLog).mockClear();
  try {
    await f.repository.createActiveRun(seed());
    await f.repository.appendActiveObservations(raws(3)); await f.repository.flushCheckpoint();
    expect(diagnosticLog).not.toHaveBeenCalled();
    expect((await f.repository.getActiveRun())?.diagnostics?.counts.GPS_OBS_SEGMENTS).toBeUndefined();
  } finally { f.native.close(); }
});
