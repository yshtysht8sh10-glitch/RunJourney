import {CYCLING_PROFILE} from '@/domain/measurement-profile';
import type {ActivityUiRuntime} from '@/components/activity-runtime';
import {CyclingService} from './cycling-service';
import {CyclingRepository} from '@/repositories/cycling-repository';
import {CyclingActivitySettings} from '@/repositories/cycling-activity-settings';
import {cyclingDatabase} from '@/repositories/cycling-database';
import {createHistoryDisplaySettings} from '@/repositories/history-display';
import {createHistoryGroupsRepository} from '@/repositories/history-groups';
import {createRouteMapSettings} from '@/repositories/route-map-settings';
import {createVoiceSettings} from '@/repositories/voice-settings';
import {DEFAULT_VOICE_ITEMS} from '@/utils/voice-format';
import {createRecoverySettings} from '@/repositories/recovery-settings';
import {CyclingGoalCues,CyclingServiceVoice,CyclingAdaptiveAudio} from './cycling-voice';
import {createRunExport} from './run-export';
import {createPagedRunExport} from './paged-export';

const preferences=createVoiceSettings(CyclingActivitySettings.storage,{...DEFAULT_VOICE_ITEMS,speed:CYCLING_PROFILE.voice.defaultSpeed});

export const CYCLING_UI_RUNTIME:ActivityUiRuntime=Object.freeze({kind:'cycling',profile:CYCLING_PROFILE,
 service:CyclingService,repository:CyclingRepository.repository,
 historyDisplay:createHistoryDisplaySettings(CyclingActivitySettings.storage,'@runjourney/cycling/history-time-display/v1'),
 groups:createHistoryGroupsRepository(CyclingActivitySettings.storage,cyclingDatabase,CyclingRepository.repository,CYCLING_PROFILE.distance),
 // Existing v39 functionality only during M1; F3 publishes the remaining
 // history actions after commonality has been technically accepted.
 richHistory:false,
 runSettings:CyclingActivitySettings.run,mapSettings:createRouteMapSettings(CyclingActivitySettings.storage),
 paceSettings:CyclingActivitySettings.pace,clockSettings:CyclingActivitySettings.clock,finishSettings:CyclingActivitySettings.finish,
 cueSettings:CyclingActivitySettings.cues,warningSettings:CyclingActivitySettings.warning,recoverySettings:createRecoverySettings(CyclingActivitySettings.storage),
 cues:CyclingGoalCues,announcements:CyclingServiceVoice,audio:CyclingAdaptiveAudio,
 transfer:Object.freeze({...createRunExport({kind:'cycling',open:cyclingDatabase,policy:CYCLING_PROFILE.distance}),
  exportPagedRun:createPagedRunExport(CyclingRepository.repository.pagedSource,false)}),
 // Remote namespace/rules and approval belong to F6. No fallback to Running.
 sync:Object.freeze({available:false,queue:async()=>{throw Error('サイクリング同期は未接続です');},client:()=>{throw Error('サイクリング同期は未接続です');}}),
 diagnostics:null,
 voicePreferences:{...preferences,setEnabled:(enabled:boolean)=>preferences.saveEnabled(enabled),
  test:async()=>{throw Error('サイクリングの試聴は機能展開後に提供します');}},
 ui:Object.freeze({goals:false,pace:false,diagnostics:false,advancedSettings:false,speed:true}),
});
