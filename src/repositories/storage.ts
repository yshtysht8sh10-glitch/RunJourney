// Native settings share the guarded database. Web review uses its independent store.
import { database } from './database';
import type { SqliteStore } from './sqlite-store';
export type SettingsStore = {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
};
/** Settings only; run history and draft use the typed SQLite repository. */
export function createSettingsStorage(open: () => Promise<SqliteStore>) {
  return {
    async getItem(key: string) { return (await open()).getSetting(key); },
    async setItem(key: string, value: string) { await (await open()).setSetting(key, value); },
    async removeItem(key: string) { await (await open()).setSetting(key, null); },
  };
}
export default createSettingsStorage(() => database());
