import type { CyclingDraft } from '@/repositories/cycling-recorder';
import type { ActiveRun, RunRecord } from '@/types/run';
import { CyclingRepository } from '@/repositories/cycling-repository';
import { CyclingActivitySettings } from '@/repositories/cycling-activity-settings';
import { cyclingDatabase } from '@/repositories/cycling-database';
import { CYCLING_PROFILE } from '@/domain/measurement-profile';
import { DEFAULT_VOICE_ITEMS } from '@/utils/voice-format';
import { MeasurementOwnership } from './measurement-ownership';
import { MeasurementSessions } from './measurement-sessions';
import { createActivityAnnouncer, activityVoiceId } from './activity-announcer';
import { createActivityVoice } from './activity-voice';
import { createGoalCues } from './goal-cues';
import { createAdaptiveAudio } from './adaptive-audio';
import { diagnosticLog } from './diagnostic-log';
import { validateCyclingSettings } from '@/repositories/cycling-settings';
import {createVoiceSettings} from '@/repositories/voice-settings';

export const CyclingAdaptiveAudio=createAdaptiveAudio(CyclingActivitySettings.storage,id=>activityVoiceId('cycling',id),true);
type Context={runId:string;generation:number;voice:ReturnType<typeof createActivityVoice>;cues:ReturnType<typeof createGoalCues>;scope:ReturnType<typeof createActivityAnnouncer>;restored?:Promise<void>};
const contexts=new Map<string,Context>();
function createContext(runId:string,generation:number):Context {
 // Native code is only loaded when an Android session actually requests audio.
 // eslint-disable-next-line @typescript-eslint/no-require-imports
 const native=require('../../modules/run-announcer').default as typeof import('../../modules/run-announcer').default;
 let context:Context|undefined;
 const report=(error:unknown)=>{if(context)context.restored=undefined;diagnosticLog('ACTIVITY_VOICE_BINDING',`${runId}:voice:${Date.now()}`,String(error),{runId,activity:'cycling',generation},'cycling');};
 const scope=createActivityAnnouncer('cycling',native,()=>MeasurementOwnership.read(),report);
 const announcer=()=>scope.forRun(runId,generation),settings=CyclingActivitySettings;
 const cues=createGoalCues({repository:CyclingRepository.repository,settings:settings.cues,open:cyclingDatabase,policy:CYCLING_PROFILE.distance,diagnosticPurpose:'cycling',announcer});
 const voice=createActivityVoice({repository:CyclingRepository.repository,storage:settings.storage,clockSettings:settings.clock,
  inputPending:run=>MeasurementSessions.hasUnappliedInput?.('cycling',run.id,Date.parse(run.startedAt))??false,
  latestInputAt:()=>CyclingRepository.repository.latestObservationPoint?.()?.timestamp,
  warningSettings:settings.warning,cueSettings:settings.cues,cues,audio:CyclingAdaptiveAudio,announcer,
  diagnosticPurpose:'cycling',distancePolicy:CYCLING_PROFILE.distance,pacePolicy:CYCLING_PROFILE.pace,defaultItems:{...DEFAULT_VOICE_ITEMS,speed:CYCLING_PROFILE.voice.defaultSpeed},speedBasis:CYCLING_PROFILE.voice.speedBasis});
 context={runId,generation,voice,cues,scope};return context;
}
async function contextFor(run:ActiveRun|RunRecord,terminal=false) {
 const runId=run.id;validateCyclingSettings((run as CyclingDraft).cyclingSettings);
 const state=await MeasurementOwnership.read(),owner=state.binding;
 if(owner&&(owner.purpose!=='cycling'||owner.sessionId!==runId||owner.status!=='ACTIVE'&&!(terminal&&['STOPPING','FINISH_FAILED'].includes(owner.status))))throw Error('CYCLING_VOICE_BINDING');
 if(!owner&&!terminal)throw Error('CYCLING_VOICE_NO_OWNER');
 const key=`${runId}:${state.generation}`;
 let context=contexts.get(key);
 if(!context){
  if(!owner)throw Error('CYCLING_VOICE_NO_TERMINAL_CONTEXT');
  context=createContext(runId,owner.generation);contexts.set(key,context);
  while(contexts.size>8)contexts.delete(contexts.keys().next().value!);
 }
 return context;
}
/** Same coordinator, reservation code and queue protocol as Running. No second speech algorithm. */
export const CyclingVoice={
 async update(run:CyclingDraft,now=Date.now(),announceStart=false):Promise<void>{
  if(!Number.isFinite(now)||run.endedAt)return;
  const context=await contextFor(run);
  context.restored??=context.voice.restore(run).catch(error=>{context.restored=undefined;throw error;});
  await context.restored;
  if(announceStart)await context.voice.started(run);
  await context.voice.updateRun(run);await context.scope.flush();
 },
 async stop(value:CyclingDraft|string):Promise<void>{
  const run=typeof value==='string'?await CyclingRepository.getActive():value;
  if(!run||typeof value==='string'&&run.id!==value)throw Error('CYCLING_VOICE_STOP_ID');
  const context=await contextFor(run,true);context.voice.stop(run.id);await context.scope.flush();
 },
 async finished(run:RunRecord):Promise<void>{
  const context=await contextFor(run,true);await context.voice.finished(run);await context.scope.flush();
 },
};

// Service lifecycle uses the same coordinator as task updates. A missing TTS
// bridge must not turn successful GPS startup or SQL saving into a failure.
async function serviceVoice(run:ActiveRun|RunRecord,operation:(context:Context)=>Promise<unknown>){
 try{const context=await contextFor(run);await operation(context);await context.scope.flush();}
 catch(error){console.warn('Cycling voice unavailable; recording retained',error);}
}
export const CyclingServiceVoice={
 async restore(run:ActiveRun|null){if(run&&!run.endedAt)await CyclingVoice.update(run as CyclingDraft).catch(error=>console.warn('Cycling voice restore unavailable',error));},
 async started(run:ActiveRun){await serviceVoice(run,context=>context.voice.started(run));},
 async updateRun(run:ActiveRun){await CyclingVoice.update(run as CyclingDraft).catch(error=>console.warn('Cycling voice update unavailable',error));},
 async goalChanged(run:ActiveRun){await serviceVoice(run,context=>context.voice.goalChanged(run));},
 async beforeGoal(run:ActiveRun){await serviceVoice(run,context=>context.voice.beforeGoal(run));},
 stop: (runId?:string)=>runId?CyclingVoice.stop(runId):Promise.resolve(),
 finished: (run:RunRecord)=>CyclingVoice.finished(run),
};
export const CyclingGoalCues={update:(run:ActiveRun)=>serviceVoice(run,context=>context.cues.update(run))};


const voicePreferences=createVoiceSettings(CyclingActivitySettings.storage,{...DEFAULT_VOICE_ITEMS,speed:CYCLING_PROFILE.voice.defaultSpeed});
/** Same persistence/coordinator methods as Running; only the Native binding differs. */
export const CyclingVoicePreferences={...voicePreferences,
 async setEnabled(enabled:boolean,run:ActiveRun|null){
  if(!run){await voicePreferences.saveEnabled(enabled);return;}
  const context=await contextFor(run);
  await context.voice.setEnabled(enabled,run);await context.scope.flush();
 },
 async test(){if((await MeasurementOwnership.read()).binding)throw Error('計測中は音声テストを開始できません');const context=createContext('preview-preferences-cycling',0);await context.voice.test();await context.scope.flush();},
};
