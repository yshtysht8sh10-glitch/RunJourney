import {createContext,useContext,type ReactNode} from 'react';
import type {Href} from 'expo-router';
import {RUNNING_PROFILE,type ActivityKind,type MeasurementProfile} from '@/domain/measurement-profile';
import {RunService} from '@/services/run-service';
import {RunRepository} from '@/repositories/run-repository';
import {HistoryDisplaySettings} from '@/repositories/history-display';
import {HistoryGroupsRepository} from '@/repositories/history-groups';
import {RunSettings} from '@/repositories/run-settings';
import {VoiceAnnouncement} from '@/services/voice-announcement';
import {RouteMapSettings} from '@/repositories/route-map-settings';
import {PaceSettingsRepository} from '@/repositories/pace-settings';
import {ClockSettingsRepository} from '@/repositories/clock-settings';
import {FinishSettings} from '@/repositories/finish-settings';
import {GoalCueSettings} from '@/repositories/goal-cue-settings';
import {GoalWarningSettingsRepository} from '@/repositories/goal-warning-settings';
import {RecoverySettings} from '@/repositories/recovery-settings';
import {GoalCues} from '@/services/goal-cues';
import {AdaptiveAudio} from '@/services/adaptive-audio';

export type ActivityScreen='run'|'history'|'settings'|'run-detail'|'run-summary'|'run-map'|'history-groups'|'history-group-detail'|'run-recovery'|'trash'|'diagnostics'|'marker-poc'|'sensor-diagnostics'|'cloud-sync'|'data-transfer';
export function activityRoute(kind:ActivityKind,screen:ActivityScreen,params?:Record<string,string>):Href{
 const aliases:Partial<Record<ActivityScreen,string>>={'run':'index','run-detail':'detail','run-map':'map'};
 const runningRelative=new Set<ActivityScreen>(['history-groups','history-group-detail','run-summary','run-recovery','cloud-sync','data-transfer']);
 const pathname=kind==='running'?(screen==='run'?'/':`${runningRelative.has(screen)?'./':'/'}${screen}`):`/cycling/${aliases[screen]??screen}`;
 return (params?{pathname,params}:pathname) as Href;
}
export type ActivityUiRuntime=Readonly<{
 kind:ActivityKind;profile:MeasurementProfile;service:typeof RunService;repository:typeof RunRepository;
 historyDisplay:typeof HistoryDisplaySettings;groups:typeof HistoryGroupsRepository;
 runSettings:typeof RunSettings;mapSettings:typeof RouteMapSettings;
 voicePreferences:Pick<typeof VoiceAnnouncement,'enabled'|'setEnabled'|'items'|'setItems'|'test'>;
 paceSettings:typeof PaceSettingsRepository;clockSettings:typeof ClockSettingsRepository;finishSettings:typeof FinishSettings;
 cueSettings:typeof GoalCueSettings;warningSettings:typeof GoalWarningSettingsRepository;recoverySettings:typeof RecoverySettings;
 cues:Pick<typeof GoalCues,'update'>;announcements:Pick<typeof VoiceAnnouncement,'restore'>;audio:typeof AdaptiveAudio;
 ui:Readonly<{goals:boolean;pace:boolean;diagnostics:boolean;advancedSettings:boolean;speed:boolean}>;
 afterChange?:()=>Promise<void>;blocked?:boolean;
 richHistory:boolean;
}>;
// Default is permanently Running: legacy routes/tests do not consult selected
// activity or another screen's state to choose a database.
export const RUNNING_UI_RUNTIME:ActivityUiRuntime=Object.freeze({kind:'running',profile:RUNNING_PROFILE,
 service:RunService,repository:RunRepository,historyDisplay:HistoryDisplaySettings,groups:HistoryGroupsRepository,richHistory:true,
 runSettings:RunSettings,mapSettings:RouteMapSettings,voicePreferences:VoiceAnnouncement,
 paceSettings:PaceSettingsRepository,clockSettings:ClockSettingsRepository,finishSettings:FinishSettings,cueSettings:GoalCueSettings,
 warningSettings:GoalWarningSettingsRepository,recoverySettings:RecoverySettings,cues:GoalCues,announcements:VoiceAnnouncement,audio:AdaptiveAudio,
 ui:Object.freeze({goals:true,pace:true,diagnostics:true,advancedSettings:true,speed:false})});
const Runtime=createContext<ActivityUiRuntime>(RUNNING_UI_RUNTIME);
export function ActivityRuntimeProvider({value,children}:{value:ActivityUiRuntime;children?:ReactNode}){
 return <Runtime.Provider key={value.kind} value={value}>{children}</Runtime.Provider>;
}
export function useActivityRuntime(){return useContext(Runtime);}
