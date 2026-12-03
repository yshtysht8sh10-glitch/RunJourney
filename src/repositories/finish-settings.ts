import Storage, { type SettingsStore } from './storage';
import { FinishGoal, validFinishGoal } from '../domain/finish-goal';
export function createFinishSettings(store: SettingsStore, key = '@runjourney/finish-goal/v1') { return {
  async get(): Promise<FinishGoal> {
    const text = await store.getItem(key);
    if (!text) return { kind: 'manual' };
    const value: unknown = JSON.parse(text);
    if (!validFinishGoal(value)) throw new Error('終了条件を確認してください');
    return value;
  },
  async save(goal: FinishGoal) {
    if (!validFinishGoal(goal)) throw new Error('距離0.1〜200km、時間1〜2880分で指定してください');
    await store.setItem(key, JSON.stringify(goal));
  },
}; }
export const FinishSettings = createFinishSettings(Storage);
