import SettingsStorage, { type SettingsStore } from '@/repositories/storage';
import { RUN_FEATURES_KEY as KEY } from './activity-settings-keys';
export type RunFeatures = { autoStop: boolean; break: boolean };
export const DEFAULT_RUN_FEATURES: RunFeatures = { autoStop: false, break: false };
export function createRunSettings(store: SettingsStore, key = KEY) { return {
  async get(): Promise<RunFeatures> {
    const stored = await store.getItem(key);
    if (!stored) return { ...DEFAULT_RUN_FEATURES };
    try { const value = JSON.parse(stored); return { autoStop: value.autoStop === true, break: value.break === true }; }
    catch { return { ...DEFAULT_RUN_FEATURES }; }
  },
  async save(value: RunFeatures) { await store.setItem(key, JSON.stringify(value)); },
}; }
export const RunSettings = createRunSettings(SettingsStorage);
