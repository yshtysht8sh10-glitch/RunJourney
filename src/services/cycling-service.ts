import { CYCLING_PROFILE } from '@/domain/measurement-profile';
import { CyclingRepository } from '@/repositories/cycling-repository';
import { CyclingSettingsRepository, validateCyclingSettings } from '@/repositories/cycling-settings';
import { CyclingActivitySettings } from '@/repositories/cycling-activity-settings';
import { TopSettingsRepository } from '@/repositories/top-settings';
import { CYCLING_LOCATION_TASK_NAME } from '@/tasks/cycling-location-task';
import { MeasurementSessions } from './measurement-sessions';
import { CyclingServiceVoice, CyclingAdaptiveAudio } from './cycling-voice';
import { createActivityGps } from './activity-gps';
import { createActivityService } from './activity-service';
import { createFinishClock } from './finish-clock';
import type { CyclingDraft } from '@/repositories/cycling-recorder';

const service=createActivityService({
 profile:CYCLING_PROFILE,repository:CyclingRepository.repository,
 gps:createActivityGps(CYCLING_PROFILE,CYCLING_LOCATION_TASK_NAME),
 runSettings:CyclingActivitySettings.run,paceSettings:CyclingActivitySettings.pace,
 clockSettings:CyclingActivitySettings.clock,finishSettings:CyclingActivitySettings.finish,
 voice:CyclingServiceVoice,audio:CyclingAdaptiveAudio,finishClock:createFinishClock(true),
 // Native sensor/marker binding is added in H4/F4. Never consume Running's
 // singleton ARMED state for a Cycling session in the meantime.
 sensors:null,topSettings:TopSettingsRepository,
 async initializeRun(run){
  const fixed=validateCyclingSettings(await CyclingSettingsRepository.get());
  return {...run,cyclingSettings:fixed,features:{...run.features!,autoStop:fixed.autoStop},
   diagnostics:run.diagnostics??{entries:[],counts:{},processed:0}} as CyclingDraft;
 },
});
const breakRun=()=>MeasurementSessions.withInput('cycling',()=>service.breakRun());
const resumeRun=()=>MeasurementSessions.withInput('cycling',()=>service.resumeRun());
/** Compatibility names only; all lifecycle decisions live in one Service. */
export const CyclingService={...service,
 breakRun,resumeRun,
 start:()=>service.startRun() as Promise<CyclingDraft>,
 getActive:()=>service.getActiveRun() as Promise<CyclingDraft|null>,
 restore:()=>service.restoreActiveRun() as Promise<CyclingDraft|null>,
 pause:(paused:boolean)=>paused?breakRun():resumeRun(),
 stop:()=>service.stopRun(),
};
