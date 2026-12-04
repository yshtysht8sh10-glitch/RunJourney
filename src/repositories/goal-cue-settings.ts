import { database } from './database';
import type { SqliteStore } from './sqlite-store';
import { CUE_SETTINGS_KEY,DEFAULT_CUES,validCueSettings,type CueSettings } from '../domain/goal-cues';
export function createGoalCueSettings(open: () => Promise<SqliteStore>, key = CUE_SETTINGS_KEY) { return {
 async readInTransaction(reader:{readSetting(key:string):Promise<string|null>}):Promise<CueSettings>{
  const text=await reader.readSetting(key);const value=text?JSON.parse(text):{...DEFAULT_CUES};
  if(!validCueSettings(value))throw Error('目標案内の設定が不正です');return value;
 },
 async get():Promise<CueSettings>{const text=await(await open()).getSetting(key);if(!text)return {...DEFAULT_CUES};const value=JSON.parse(text);if(!validCueSettings(value))throw Error('目標案内の設定が不正です');return value;},
 async save(value:Pick<CueSettings,'turnaround'|'countdown'>){
  if(typeof value.turnaround!=='boolean'||typeof value.countdown!=='boolean')throw Error('設定が不正です');
  return (await open()).atomic(async s=>{const text=await s.readSetting(key);const old=text?JSON.parse(text):DEFAULT_CUES;if(!validCueSettings(old))throw Error('設定が不正です');
   const next={...value,version:old.version+1};if(!validCueSettings(next))throw Error('設定の保存上限です');await s.writeSetting(key,JSON.stringify(next));return next;});
 },
 async set(field:'turnaround'|'countdown',enabled:boolean){
  if(!['turnaround','countdown'].includes(field)||typeof enabled!=='boolean')throw Error('設定が不正です');
  return (await open()).atomic(async s=>{const text=await s.readSetting(key),old=text?JSON.parse(text):DEFAULT_CUES;
   if(!validCueSettings(old))throw Error('設定が不正です');
   const next={...old,[field]:enabled,version:old.version+1};if(!validCueSettings(next))throw Error('設定の保存上限です');
   await s.writeSetting(key,JSON.stringify(next));return next;
  });
 },
}; }
export const GoalCueSettings = createGoalCueSettings(() => database());
