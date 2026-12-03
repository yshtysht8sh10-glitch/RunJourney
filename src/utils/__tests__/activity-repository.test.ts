/// <reference types="node" />
import { DatabaseSync } from 'node:sqlite';
import { createActivityRepository } from '@/repositories/activity-repository';
import { SqliteStore, type SqlConnection } from '@/repositories/sqlite-store';
const start = 1800000000000;
function fixture() {
  const native = new DatabaseSync(':memory:'); let failing = false;
  const connection: SqlConnection = {
    execAsync: async sql => { native.exec(sql); },
    runAsync: async (sql, ...params) => { if (failing && sql.startsWith('INSERT INTO gps_points')) throw Error('synthetic disk failure'); return native.prepare(sql).run(...params); },
    getAllAsync: async <T,>(sql: string, ...params: (string | number | null)[]) => native.prepare(sql).all(...params) as T[],
  };
  const store = new SqliteStore(connection);
  return { native, store, repository: createActivityRepository(async () => store), fail: (value: boolean) => { failing = value; } };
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
