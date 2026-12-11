import {RUNNING_PACE_POLICY,type PaceValidationPolicy} from '@/domain/measurement-profile';
import Storage, { type SettingsStore } from './storage';
import { DEFAULT_PACE_SETTINGS, PaceSettings, validPaceSettings } from '../domain/pace-workout';
export const PACE_SETTINGS_KEY = '@runjourney/pace-workout/v1';
export function createPaceSettings(store: SettingsStore, key = PACE_SETTINGS_KEY, pacePolicy: PaceValidationPolicy = RUNNING_PACE_POLICY) { return {
  async get(): Promise<PaceSettings> {
    try {
      const text = await store.getItem(key);
      const value: unknown = text ? JSON.parse(text) : null;
      return validPaceSettings(value,pacePolicy) ? value : { ...DEFAULT_PACE_SETTINGS };
    } catch { return { ...DEFAULT_PACE_SETTINGS }; }
  },
  async save(value: PaceSettings) {
    if (!validPaceSettings(value,pacePolicy)) throw new Error(pacePolicy.minSecPerKm===120&&pacePolicy.maxSecPerKm===1800?'距離0.1〜200km、ペース2〜30分/km、許容幅0〜120秒、通知60〜600秒、目標時間48時間以内で設定してください':`距離0.1〜200km、ペース${pacePolicy.minSecPerKm}〜${pacePolicy.maxSecPerKm}秒/km、許容幅0〜120秒、通知60〜600秒、目標時間48時間以内で設定してください`);
    await store.setItem(key, JSON.stringify(value));
  },
}; }
export const PaceSettingsRepository = createPaceSettings(Storage);
