import {CyclingDiagnostics} from './cycling-diagnostics';
import {CYCLING_BACKUP_CODEC} from './cycling-backup-codec';
import {CYCLING_PROFILE} from '@/domain/measurement-profile';
import type {ActivityUiRuntime} from '@/components/activity-runtime';
import {CyclingService} from './cycling-service';
import {CyclingRepository} from '@/repositories/cycling-repository';
import {CyclingActivitySettings} from '@/repositories/cycling-activity-settings';
import {cyclingDatabase} from '@/repositories/cycling-database';
import {createHistoryDisplaySettings} from '@/repositories/history-display';
import {createHistoryGroupsRepository} from '@/repositories/history-groups';
import {createRouteMapSettings} from '@/repositories/route-map-settings';
import {createRecoverySettings} from '@/repositories/recovery-settings';
import {CyclingGoalCues,CyclingServiceVoice,CyclingAdaptiveAudio,CyclingVoicePreferences} from './cycling-voice';
import {createRunExport} from './run-export';
import {createPagedRunExport} from './paged-export';


export const CYCLING_UI_RUNTIME:ActivityUiRuntime=Object.freeze({kind:'cycling',profile:CYCLING_PROFILE,
 service:CyclingService,repository:CyclingRepository.repository,
 historyDisplay:createHistoryDisplaySettings(CyclingActivitySettings.storage,'@runjourney/cycling/history-time-display/v1'),
 groups:createHistoryGroupsRepository(CyclingActivitySettings.storage,cyclingDatabase,CyclingRepository.repository,CYCLING_PROFILE.distance),
 // Shared history actions use only this runtime's fixed store and routes.
 richHistory:true,
 runSettings:CyclingActivitySettings.run,mapSettings:createRouteMapSettings(CyclingActivitySettings.storage),
 paceSettings:CyclingActivitySettings.pace,clockSettings:CyclingActivitySettings.clock,finishSettings:CyclingActivitySettings.finish,
 cueSettings:CyclingActivitySettings.cues,warningSettings:CyclingActivitySettings.warning,recoverySettings:createRecoverySettings(CyclingActivitySettings.storage),
 cues:CyclingGoalCues,announcements:CyclingServiceVoice,audio:CyclingAdaptiveAudio,
 transfer:Object.freeze({...createRunExport({kind:'cycling',open:cyclingDatabase,policy:CYCLING_PROFILE.distance,codec:CYCLING_BACKUP_CODEC}),
  exportPagedRun:createPagedRunExport(CyclingRepository.repository.pagedSource,true,'cycling')}),
 // Remote namespace/rules and approval belong to F6. No fallback to Running.
 sync:Object.freeze({available:false,queue:async()=>{throw Error('サイクリング同期は未接続です');},client:()=>{throw Error('サイクリング同期は未接続です');}}),
 diagnostics:CyclingDiagnostics,
 voicePreferences:CyclingVoicePreferences,
 ui:Object.freeze({goals:true,pace:true,diagnostics:true,advancedSettings:true,speed:true}),
});
