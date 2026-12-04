import type { CyclingDraft } from '@/repositories/cycling-recorder';
import type { ActiveRun, RunRecord } from '@/types/run';
import { CyclingRepository } from '@/repositories/cycling-repository';
import { CyclingActivitySettings } from '@/repositories/cycling-activity-settings';
import { cyclingDatabase } from '@/repositories/cycling-database';
import { CYCLING_PROFILE } from '@/domain/measurement-profile';
import { DEFAULT_VOICE_ITEMS } from '@/utils/voice-format';
import { MeasurementOwnership } from './measurement-ownership';
import { createActivityAnnouncer, activityVoiceId } from './activity-announcer';
import { createActivityVoice } from './activity-voice';
import { createGoalCues } from './goal-cues';
import { createAdaptiveAudio } from './adaptive-audio';
import { diagnosticLog } from './diagnostic-log';
import { validateCyclingSettings } from '@/repositories/cycling-settings';
import { VOICE_SETTING_KEY } from '@/repositories/activity-settings-keys';

export const CyclingAdaptiveAudio=createAdaptiveAudio(CyclingActivitySettings.storage,id=>activityVoiceId('cycling',id),true);
type Context={runId:string;generation:number;voice:ReturnType<typeof createActivityVoice>;scope:ReturnType<typeof createActivityAnnouncer>;restored?:Promise<void>};
const contexts=new Map<string,Context>();
function createContext(run:ActiveRun|RunRecord,generation:number):Context {
 const runId=run.id,fixed=validateCyclingSettings((run as CyclingDraft).cyclingSettings);
 // Native code is only loaded when an Android session actually requests audio.
 // eslint-disable-next-line @typescript-eslint/no-require-imports
 const native=require('../../modules/run-announcer').default as typeof import('../../modules/run-announcer').default;
 let context:Context|undefined;
 const report=(error:unknown)=>{if(context)context.restored=undefined;diagnosticLog('ACTIVITY_VOICE_BINDING',`${runId}:voice:${Date.now()}`,String(error),{runId,activity:'cycling',generation});};
 const scope=createActivityAnnouncer('cycling',native,()=>MeasurementOwnership.read(),report);
 const announcer=()=>scope.forRun(runId,generation),settings=CyclingActivitySettings;
 const runtimeStorage={...settings.storage,getItem:async(key:string)=>key===VOICE_SETTING_KEY?(fixed.voice?'on':'off'):settings.storage.getItem(key)};
 const cues=createGoalCues({repository:CyclingRepository.repository,settings:settings.cues,open:cyclingDatabase,policy:CYCLING_PROFILE.distance,announcer});
 const voice=createActivityVoice({repository:CyclingRepository.repository,storage:runtimeStorage,clockSettings:settings.clock,
  warningSettings:settings.warning,cueSettings:settings.cues,cues,audio:CyclingAdaptiveAudio,announcer,
  distancePolicy:CYCLING_PROFILE.distance,defaultItems:{...DEFAULT_VOICE_ITEMS,speed:CYCLING_PROFILE.voice.defaultSpeed},speedBasis:CYCLING_PROFILE.voice.speedBasis});
 context={runId,generation,voice,scope};return context;
}
async function contextFor(run:ActiveRun|RunRecord,terminal=false) {
 const runId=run.id;
 const state=await MeasurementOwnership.read(),owner=state.binding;
 if(owner&&(owner.purpose!=='cycling'||owner.sessionId!==runId||owner.status!=='ACTIVE'&&!(terminal&&['STOPPING','FINISH_FAILED'].includes(owner.status))))throw Error('CYCLING_VOICE_BINDING');
 if(!owner&&!terminal)throw Error('CYCLING_VOICE_NO_OWNER');
 const key=`${runId}:${state.generation}`;
 let context=contexts.get(key);
 if(!context){
  if(!owner)throw Error('CYCLING_VOICE_NO_TERMINAL_CONTEXT');
  context=createContext(run,owner.generation);contexts.set(key,context);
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
 async stop(run:CyclingDraft):Promise<void>{
  const context=await contextFor(run,true);context.voice.stop(run.id);await context.scope.flush();
 },
 async finished(run:RunRecord):Promise<void>{
  const context=await contextFor(run,true);await context.voice.finished(run);await context.scope.flush();
 },
};
