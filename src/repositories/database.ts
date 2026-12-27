import * as SQLite from 'expo-sqlite';
import { DATABASE_NAME, SqliteStore } from './sqlite-store';
import { assertStorageCompatible } from './storage-compatibility';
import { testSaveDraftProfiler } from '@/services/save-draft-performance';

let opening: Promise<SqliteStore> | undefined;
export function database(): Promise<SqliteStore> {
  if (!opening) opening = assertStorageCompatible().then(() => SQLite.openDatabaseAsync(DATABASE_NAME)).then(async db => {
    const store = new SqliteStore(db, undefined, undefined, testSaveDraftProfiler('running')); await store.atomic(async () => undefined); return store;
  }).catch(error => { opening = undefined; throw error; });
  return opening;
}
