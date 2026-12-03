import Storage, { type SettingsStore } from './storage';
import { DEFAULT_GOAL_WARNING, validGoalWarning, type GoalWarningSettings } from '../domain/run-notices';
export function createGoalWarningSettings(store: SettingsStore, key = '@runjourney/goal-warning/v1') {
let cached: GoalWarningSettings | undefined;
return {
  async get(): Promise<GoalWarningSettings> {
    if(cached) return {...cached};
    const text = await store.getItem(key);
    if (!text) { cached={...DEFAULT_GOAL_WARNING};return {...cached}; }
    const value = JSON.parse(text);
    if (!validGoalWarning(value)) throw Error('終了予告の設定が不正です');
    cached=value;return {...value};
  },
  async save(value: GoalWarningSettings) {
    if (!validGoalWarning(value)) throw Error('予告距離50〜5000m、時間10〜600秒で指定してください');
    await store.setItem(key, JSON.stringify(value));
    cached={...value};
  },
}; }
export const GoalWarningSettingsRepository = createGoalWarningSettings(Storage);
