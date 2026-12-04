/// <reference types="node" />
import { DatabaseSync } from 'node:sqlite';
import { createHistoryGroupsRepository } from '@/repositories/history-groups';
import { createSettingsStorage } from '@/repositories/storage';
import { SqliteStore, type SqlConnection } from '@/repositories/sqlite-store';
import type { RunRepository } from '@/repositories/run-repository';
import { CYCLING_PROFILE } from '@/domain/measurement-profile';

function fixture() {
  const native = new DatabaseSync(':memory:');
  const connection: SqlConnection = {
    execAsync: async sql => { native.exec(sql); },
    runAsync: async (sql, ...params) => native.prepare(sql).run(...params),
    getAllAsync: async <T,>(sql: string, ...params: (string | number | null)[]) => native.prepare(sql).all(...params) as T[],
  };
  const store = new SqliteStore(connection), open = async () => store;
  const records: Pick<typeof RunRepository, 'pagedSource'> = {
    pagedSource: id => ({
      summary: async () => ({ kind: 'run-summary', id, startedAt: new Date(id === 'a' ? 0 : 110000).toISOString(),
        endedAt: new Date(id === 'a' ? 100000 : 200000).toISOString(), distanceMeters: 1000, originalDistanceMeters: 1000,
        activeRunningTime: 90000, wallClockElapsed: 90000, pointCount: 0,
        counts: { gps: 0, events: 0, metadata: 0, operations: 0, diagnostics: 0 } }),
      read: async () => { throw Error('no GPS read for empty summaries'); },
    }),
  };
  return { native, store, repository: createHistoryGroupsRepository(createSettingsStorage(open), open, records, CYCLING_PROFILE.distance) };
}

test('group create/remove isolate same member IDs and settings key across SQLite stores', async () => {
  const a = fixture(), b = fixture();
  try {
    const beforeB = JSON.stringify(await b.store.snapshot());
    const group = await a.repository.create(['a', 'b']);
    expect((await a.repository.get())[0].memberIds).toEqual(['a', 'b']);
    expect(await b.repository.get()).toEqual([]);
    expect(JSON.stringify(await b.store.snapshot())).toBe(beforeB);
    await a.repository.remove(group.id);
    expect(await a.repository.get()).toEqual([]);
    expect(JSON.stringify(await b.store.snapshot())).toBe(beforeB);
  } finally { a.native.close(); b.native.close(); }
});
