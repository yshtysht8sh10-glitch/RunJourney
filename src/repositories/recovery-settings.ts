import Storage, { type SettingsStore } from './storage';
// v25 kept this switch in component state only; no persisted legacy key exists.
export const RECOVERY_SETTING_KEY = '@runjourney/recovery-analysis/v1';
export function createRecoverySettings(store: SettingsStore, key = RECOVERY_SETTING_KEY) {
const listeners=new Set<()=>void>();
return {
  async get(){return (await store.getItem(key))==='true';},
  async save(enabled:boolean){await store.setItem(key,String(enabled));listeners.forEach(fn=>fn());},
  subscribe(fn:()=>void){listeners.add(fn);return()=>{listeners.delete(fn);};},
}; }
export const RecoverySettings = createRecoverySettings(Storage);
