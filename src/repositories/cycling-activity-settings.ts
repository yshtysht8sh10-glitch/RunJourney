import {CYCLING_PROFILE} from '@/domain/measurement-profile';
import { cyclingDatabase } from './cycling-database';
import { createSettingsStorage } from './storage';
import { createRunSettings } from './run-settings';
import { createClockSettings } from './clock-settings';
import { createPaceSettings } from './pace-settings';
import { createFinishSettings } from './finish-settings';
import { createGoalWarningSettings } from './goal-warning-settings';
import { createGoalCueSettings } from './goal-cue-settings';
import { CYCLING_SETTINGS_KEY, DEFAULT_CYCLING_SETTINGS, validateCyclingSettings } from './cycling-settings';
import { RUN_FEATURES_KEY, VOICE_SETTING_KEY } from './activity-settings-keys';
import type { SqliteStore } from './sqlite-store';
import {ROUTE_MAP_KEY} from './route-map-settings';
const BREAK_KEY='@runjourney/cycling/manual-break/v1';
/** Legacy aggregate remains canonical; shared functions use a fixed, translating settings port. */
export function createCyclingActivitySettings(open:()=>Promise<SqliteStore>) {
 const base=createSettingsStorage(open);
 const legacy=async()=>{const text=await base.getItem(CYCLING_SETTINGS_KEY);return text===null?{...DEFAULT_CYCLING_SETTINGS}:validateCyclingSettings(JSON.parse(text));};
 const storage={
  async getItem(key:string){
   if(key===VOICE_SETTING_KEY)return (await legacy()).voice?'on':'off';
   if(key===ROUTE_MAP_KEY)return (await legacy()).map?'on':'off';
   if(key===RUN_FEATURES_KEY)return JSON.stringify({autoStop:(await legacy()).autoStop,break:(await base.getItem(BREAK_KEY))!=='false'});
   return base.getItem(key);
  },
  async setItem(key:string,value:string){
   if(key!==VOICE_SETTING_KEY&&key!==RUN_FEATURES_KEY&&key!==ROUTE_MAP_KEY)return base.setItem(key,value);
   const features=key===RUN_FEATURES_KEY?JSON.parse(value):null;
   if(features?(typeof features.autoStop!=='boolean'||typeof features.break!=='boolean'):!['on','off'].includes(value))throw Error('サイクリング設定が不正です');
   await(await open()).atomic(async tx=>{
    const text=await tx.readSetting(CYCLING_SETTINGS_KEY),raw=text===null?{...DEFAULT_CYCLING_SETTINGS}:JSON.parse(text),old=validateCyclingSettings(raw);
    const next=validateCyclingSettings({...old,...(features?{autoStop:features.autoStop}:key===ROUTE_MAP_KEY?{map:value==='on'}:{voice:value==='on'})});
    await tx.writeSetting(CYCLING_SETTINGS_KEY,JSON.stringify({...raw,...next}));
    if(features)await tx.writeSetting(BREAK_KEY,String(features.break));
   });
  },
 };
 return {storage,run:createRunSettings(storage),clock:createClockSettings(storage),pace:createPaceSettings(storage,undefined,CYCLING_PROFILE.pace),
  finish:createFinishSettings(storage),warning:createGoalWarningSettings(storage),cues:createGoalCueSettings(open)};
}
export const CyclingActivitySettings=createCyclingActivitySettings(cyclingDatabase);
