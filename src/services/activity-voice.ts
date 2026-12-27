import { paceAnnouncementMessage, type PaceAnnouncementSample } from '@/domain/pace-workout';
import { pacePeriodicSnapshots, paceSchedule, type PacePeriodicCursor } from '@/domain/pace-periodic';
import { goalRevision, goalWarning, startMessage } from '@/domain/run-notices';
import { GoalCues,cueContext } from './goal-cues';
import { GoalCueSettings } from '@/repositories/goal-cue-settings';
import { GoalWarningSettingsRepository } from '@/repositories/goal-warning-settings';
import { ClockSettingsRepository } from '@/repositories/clock-settings';
import SettingsStorage from '@/repositories/storage';
import { Platform } from 'react-native';

import { ActiveRun, RunRecord } from '@/types/run';
import { finishVoice } from '@/domain/finish-voice';
import { diagnosticLog as appendDiagnostic } from '@/services/diagnostic-log';
import { AdaptiveAudio } from '@/services/adaptive-audio';
import { announcementClock, completedLapAnalysis, stateOf } from '@/utils/run-model';
import { analyzePace, DEFAULT_LAP_MS } from '@/utils/pace-analysis';
import { DEFAULT_VOICE_ITEMS, formatAnnouncement, VoiceItems } from '@/utils/voice-format';
import { distanceBetween } from '@/utils/distance';
import { lapDifferenceMessage, activeBoundaryWallTime, kilometerLaps, recoveryGuidance, stopHint, voiceSnapshot } from '@/domain/voice-guidance';
import { RunRepository } from '@/repositories/run-repository';
import { validPaceState, validPaceLapState } from '@/domain/pace-workout';

import {createVoiceSettings} from '@/repositories/voice-settings';
// Keep the trigger separate from the UI so distance and other intervals can be added later.
const FIVE_MINUTES_MS = DEFAULT_LAP_MS;

function nativeAnnouncer() {
  if (Platform.OS !== 'android') return null;
  // Loaded only on Android: other platforms have no native TTS service.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  return require('../../modules/run-announcer').default as typeof import('../../modules/run-announcer').default & {
    pacePeriodicVersion?: () => number;
    pacePeriodicState?: (runId: string, configKey: string) => string;
  };
}

export type ActivityVoiceDependencies = {
  diagnosticPurpose?:import('../domain/measurement-profile').MeasurementPurpose;
  distancePolicy?: import('../domain/measurement-profile').DistancePolicy;
  pacePolicy?: import('../domain/measurement-profile').PaceValidationPolicy;
  announcer?: typeof nativeAnnouncer;
  defaultItems?: VoiceItems;
  speedBasis?: 'lap'|'total';
  inputPending?: (run: ActiveRun) => boolean;
  latestInputAt?: () => number | undefined;
  repository: Pick<typeof RunRepository, 'getRecentObservations' | 'getActiveRun'>;
  storage: Pick<typeof SettingsStorage, 'getItem' | 'setItem'>;
  clockSettings: typeof ClockSettingsRepository;
  warningSettings: typeof GoalWarningSettingsRepository;
  cueSettings: typeof GoalCueSettings;
  cues: typeof GoalCues;
  audio: typeof AdaptiveAudio;
};
/** State and settings ports are fixed per coordinator; Native queue semantics stay unchanged. */
export function createActivityVoice(dependencies: ActivityVoiceDependencies) {
const diagnosticLog:typeof appendDiagnostic=dependencies.diagnosticPurpose&&dependencies.diagnosticPurpose!=='running'?(type,id,status,data)=>appendDiagnostic(type,id,status,data,dependencies.diagnosticPurpose):appendDiagnostic;
const voiceNativePort = dependencies.announcer ?? nativeAnnouncer;
const voiceDistancePolicy = dependencies.distancePolicy;
const voicePacePolicy = dependencies.pacePolicy;
const voiceDefaultItems = dependencies.defaultItems ?? DEFAULT_VOICE_ITEMS;
const { repository: voiceRepositoryPort, storage: voiceStoragePort, clockSettings: voiceClockPort,
  warningSettings: voiceWarningPort, cueSettings: voiceCueSettingsPort, cues: voiceCuesPort, audio: voiceAudioPort } = dependencies;
const preferences=createVoiceSettings(voiceStoragePort,voiceDefaultItems);
const warningSeen = new Set<string>();
const warningDecisions = new Map<string,string>();
let warningInFlight: Promise<void> | undefined;
let pendingWarning: ActiveRun | undefined;
async function noticeContext(run: ActiveRun) { const observations=(await voiceRepositoryPort.getRecentObservations(4000,Date.now())).slice(-6).map(p=>({...p,speed:p.speed??undefined,accuracy:p.accuracy??undefined})); return { runId: run.id, state: stateOf(run), paused: stateOf(run) !== 'RUNNING', ended: !!run.endedAt,
  latestEventIndex: (run.events?.length ?? 0)-1, cancelCandidate: !run.features?.autoStop || !stopHint(observations,Date.now()), goalRevision: goalRevision(run), goalRevisionIndex: run.goalChanges?.length ?? 0 }; }
const VoiceAnnouncement = {
  async goalChanged(run: ActiveRun) {
    try { await voiceNativePort()?.notifyBatch?.(JSON.stringify({...(await noticeContext(run)),notices:[]})); }
    catch(error) { console.warn('Goal voice invalidation unavailable; saved goal retained',error); }
    void voiceCuesPort.update(run);
  },
  async previewRunNotice(type: 'RUN_STARTED' | 'GOAL_WARNING' | 'KILOMETER_LAP' | 'FIVE_MINUTES' | 'PACE_WARNING' | 'AUTO_STOP_CONFIRMED' | 'AUTO_RESUME_CONFIRMED') {
    if (await voiceRepositoryPort.getActiveRun()) throw Error('走行中はこのテストを使えません');
    const now=Date.now(), run:ActiveRun={id:`preview-${type}-${now}`,startedAt:new Date(now).toISOString(),createdAt:'',updatedAt:'',points:[],distanceMeters:0,finishGoal:{kind:'distance',meters:10000},features:{autoStop:true,break:false}};
    const message=type==='RUN_STARTED'?startMessage(run,{enabled:true,minutes:10}):type==='GOAL_WARNING'?'目標まで残り500メートルです。延長する場合は目標を変更してください。':type==='KILOMETER_LAP'?'5キロを通過しました。'+lapDifferenceMessage(-3,12):type==='FIVE_MINUTES'?'5分経過しました。走行距離は1キロメートルです。':type==='PACE_WARNING'?paceAnnouncementMessage({runId:'preview',at:120000,savings:36,meters:8300,target:360},{runId:'preview',at:60000,savings:41,meters:8100,target:360}):type==='AUTO_STOP_CONFIRMED'?'走行タイマーを一時停止しました。':'走行タイマーを再開しました。';
    const context=await noticeContext(run);
    if(type==='AUTO_STOP_CONFIRMED'){context.state='AUTO_STOP';context.paused=true;}
    const id=run.id+':test';diagnosticLog('VOICE_GENERATED',id,type,{runId:run.id,simulation:true});
    await voiceNativePort()?.notifyBatch?.(JSON.stringify({...context,notices:[{id,type,priority:type.startsWith('AUTO_')?100:type==='KILOMETER_LAP'?70:type==='FIVE_MINUTES'?40:type==='PACE_WARNING'?20:60,generatedAt:now,expiresAt:now+30000,message:'これは音声確認のテストです。'+message,data:{runId:run.id,simulation:true,goalRevision:goalRevision(run)}}]}));
  },
  async started(run: ActiveRun) {
    void voiceCuesPort.update(run);
    try {
      const now=Date.now(), id=`${run.id}:start`, expiresAt=Date.parse(run.startedAt)+30000;
      const clock=run.startClockSettings ?? await voiceClockPort.get();
      diagnosticLog('VOICE_GENERATED',id,'RUN_STARTED',{runId:run.id,generatedAt:now,expiresAt,actualGoal:run.finishGoal,autoStop:run.features?.autoStop,clock});
      await voiceNativePort()?.notifyBatch?.(JSON.stringify({...(await noticeContext(run)),clock:{...clock,startedAt:Date.parse(run.startedAt)},notices:[{id,type:'RUN_STARTED',priority:60,message:startMessage(run,clock),generatedAt:now,expiresAt,data:{runId:run.id}}]}));
    } catch(error) { console.warn('Start voice unavailable; recording retained',error); }
  },
  beforeGoal(run: ActiveRun): Promise<void> {
    void voiceCuesPort.update(run);
    pendingWarning = run;
    const work=async(request: ActiveRun)=>{
      try {
        const settings = await voiceWarningPort.get();
        const run = await voiceRepositoryPort.getActiveRun();
        if (!run || run.endedAt || run.id !== request.id || goalRevision(run) !== goalRevision(request)) return;
        const decision=goalWarning(run,settings,Date.now(),voiceDistancePolicy);
        const cues=await voiceCueSettingsPort.get();
        if(cueContext(run,cues,Date.now(),voiceDistancePolicy).suppressWarning){diagnosticLog('GOAL_WARNING_DECISION',run.id+':warning:'+goalRevision(run),'SUPPRESSED_BY_COUNTDOWN',{runId:run.id,remaining:decision.remaining});return;}
        const key=run.id+':warning:'+goalRevision(run);
        const status=decision.reason==='DUE'&&warningSeen.has(key)?'ALREADY_GENERATED_FOR_GOAL':decision.reason;
        if(warningDecisions.get(run.id)!==status) { diagnosticLog('GOAL_WARNING_DECISION',key,status,{runId:run.id,revision:goalRevision(run),remaining:decision.remaining}); warningDecisions.set(run.id,status);while(warningDecisions.size>32)warningDecisions.delete(warningDecisions.keys().next().value!); }
        if(decision.reason!=='DUE'||!decision.message||warningSeen.has(key))return;
        warningSeen.add(key);while(warningSeen.size>2048)warningSeen.delete(warningSeen.values().next().value!);
        const now=Date.now();
        diagnosticLog('VOICE_GENERATED',key,'GOAL_WARNING',{runId:run.id,generatedAt:now,remaining:decision.remaining});
        await voiceNativePort()?.notifyBatch?.(JSON.stringify({...(await noticeContext(run)),notices:[{id:key,type:'GOAL_WARNING',priority:60,message:decision.message,generatedAt:now,expiresAt:now+15000,data:{runId:run.id,goalRevision:goalRevision(run)}}]}));
      } catch(error) { console.warn('Goal warning unavailable; goal detection retained',error); }
    };
    if(!warningInFlight) warningInFlight=(async()=>{while(pendingWarning){const next=pendingWarning;pendingWarning=undefined;await work(next);}})().finally(()=>{warningInFlight=undefined;});
    return warningInFlight;
  },
  async finished(run: RunRecord): Promise<void> {
    const allowed = await this.enabled() || validPaceState(run.paceWorkout,voicePacePolicy) && run.paceWorkout.voice;
    if (!allowed) { diagnosticLog('RUN_FINISH_VOICE', `${run.id}:finish`, 'SUPPRESSED_VOICE_OFF', { runId: run.id }); return; }
    const summary = finishVoice(run,voiceDistancePolicy), now = Date.now();
    diagnosticLog('VOICE_GENERATED',`${run.id}:finish`,'RUN_GOAL_FINISHED',{runId:run.id,generatedAt:now});
    await voiceNativePort()?.notifyBatch?.(JSON.stringify({ runId: run.id, ended: true, cancelCandidate: true, paused: true,
      notices: [{ id: `${run.id}:finish`, type: 'RUN_GOAL_FINISHED', message: summary.message, generatedAt: now, dispatchedAt: now, queuedAt: now, expiresAt: now + 30000, priority: 110, data: summary.data }] }));
  },
  async achieved(runId: string, message: string): Promise<void> {
    const now = Date.now();
    await voiceNativePort()?.notifyBatch?.(JSON.stringify({ runId, ended: true, cancelCandidate: true, paused: true,
      notices: [{ id: `${runId}:finish`, type: 'RUN_GOAL_FINISHED', message, queuedAt: now, expiresAt: now + 30000, priority: 110, data: { runId } }] }));
  },
  async debugLog(limit = 12): Promise<string> { return await voiceNativePort()?.voiceLog?.(limit) ?? '[]'; },
  diagnostics() { return voiceNativePort()?.diagnostics?.() ?? null; },
  async items(): Promise<VoiceItems> {
    return preferences.items();
  },
  async setItems(items: VoiceItems): Promise<void> {
    await preferences.setItems(items);
  },
  async test(): Promise<void> {
    const items = await this.items();
    const lap = analyzePace(15 * 60_000, 20 * 60_000, 826.73);
    voiceNativePort()?.test(formatAnnouncement(20 * 60_000, 3200, lap, items, dependencies.speedBasis));
  },
  async enabled(): Promise<boolean> {
    return preferences.enabled();
  },
  async setEnabled(enabled: boolean, activeRun: ActiveRun | null): Promise<void> {
    await preferences.saveEnabled(enabled);
    committedPreference = { revision: (committedPreference?.revision ?? 0) + 1, value: enabled };
    if(!enabled)periodicCancellationEpoch++;
    if(!enabled)cancelPending(activeRun?.id,'PERIODIC_DISABLED','FIVE_MINUTES');
    if (periodicPreference) periodicPreference.value = enabled;
    if (!enabled && !activeRun?.paceWorkout?.voice) voiceAudioPort.stop();
    if (enabled && activeRun) this.start(activeRun);
    else if (!(await voiceClockPort.get()).enabled
      && !((voiceNativePort()?.pacePeriodicVersion?.() ?? 0) >= 1 && validPaceState(activeRun?.paceWorkout,voicePacePolicy) && activeRun.paceWorkout.voice)) voiceNativePort()?.stop();
  },
  async restore(activeRun: ActiveRun | null): Promise<void> {
    try {
      if (activeRun && (await this.enabled() || (await voiceClockPort.get()).enabled
        || (voiceNativePort()?.pacePeriodicVersion?.() ?? 0) >= 1 && validPaceState(activeRun.paceWorkout,voicePacePolicy) && activeRun.paceWorkout.voice)) this.start(activeRun);
      else this.stop();
    } catch (error) {
      console.warn('Voice announcement could not be restored', error);
    }
  },
  start(run: ActiveRun): void {
    const native = voiceNativePort();
    const clock = announcementClock(run);
    native?.updateClock(clock.activeMs, clock.paused, clock.confirmedActiveMs);
    native?.start(Date.parse(run.startedAt), FIVE_MINUTES_MS);
    native?.updateDistance(run.distanceMeters);
    void this.updateRun(run);
  },
  async updateRun(run: ActiveRun): Promise<void> {
    void voiceCuesPort.update(run);
    if (voiceNativePort()?.notifyBatch) {
      try { await queueGuidance(run); } catch (error) { console.warn('Voice guidance failed; GPS retained', error); }
      return;
    }
    // Independent of #6's periodic switch, but uses its one native TTS queue.
    // Old binaries without this optional bridge keep recording normally.
    try {
      const s = run.paceWorkout;
      const allowed = validPaceState(s,voicePacePolicy) && s.voice && !run.endedAt && stateOf(run) === 'RUNNING';
      const notice = validPaceState(s,voicePacePolicy) ? s.notice : undefined;
      voiceNativePort()?.updateWorkout?.(notice?.key ?? '', notice?.message ?? '', (notice?.at ?? 0) + 20_000, allowed);
    } catch (error) { console.warn('Pace voice update failed; recording continues', error); }
    try {
      if (!(await this.enabled())) return;
      const clock = announcementClock(run);
      const active = clock.confirmedActiveMs < 0 ? clock.activeMs : clock.confirmedActiveMs;
      const native = voiceNativePort();
      native?.updateClock(clock.activeMs, clock.paused, clock.confirmedActiveMs);
      native?.updateDistance(run.distanceMeters);
      // A background callback can confirm stop *and* resume. Deliver all unseen
      // transitions; native persistence deduplicates monotonically by event index.
      (run.events ?? []).forEach((event, index) => {
        if (event.state === 'AUTO_STOP' && !run.features?.autoStop || event.state === 'BREAK' && !run.features?.break) return;
        native?.transition(`${run.id}:${index}:${event.timestamp}:${event.state}`, event.state === 'AUTO_STOP' ? '停止しました' : event.state === 'BREAK' ? '休憩します' : '走行を再開します');
      });
      const analysis = completedLapAnalysis(run, active, undefined, voiceDistancePolicy);
      if (!analysis) return;
      const message = formatAnnouncement(analysis.endMs, analysis.total.distanceMeters, analysis.lap, await this.items(), dependencies.speedBasis);
      voiceNativePort()?.updateAnnouncement(analysis.index, message);
    } catch (error) { console.warn('Voice announcement update failed', error); }
  },
  async updateState(run: ActiveRun): Promise<void> {
    void voiceCuesPort.update(run);
    if (!voiceNativePort()?.notifyBatch) return;
    try { await queueGuidance(run, true); } catch (error) { console.warn('Early voice feedback failed; recording continues', error); }
  },
  updateDistance(distanceMeters: number): void {
    try {
      voiceNativePort()?.updateDistance(distanceMeters);
    } catch (error) {
      console.warn('Voice announcement distance update failed', error);
    }
  },
  stop(runId?: string): void {
    cancelPending(runId,'RUN_STOPPED');
    if (!runId) voiceAudioPort.stop();
    if (runId) {
      voiceCuesPort.stop(runId);
      finishedRuns.add(runId);
      while (finishedRuns.size > 32) finishedRuns.delete(finishedRuns.values().next().value!);
      if (pendingGuidance?.run.id === runId) pendingGuidance = undefined;
    }
    try {
      voiceNativePort()?.stop();
    } catch (error) {
      console.warn('Voice announcement stop failed', error);
    }
  },
};

let lapCache: { key: string; laps: ReturnType<typeof kilometerLaps> } | undefined;
const sentNotices = new Set<string>();
let lastBatchState = '';
let hintSession = { runId: '', active: false, lastAt: -Infinity, detectedAt: 0, lowSpeedAt: 0 };
let pendingGuidance: { run: ActiveRun; stateOnly: boolean } | undefined;
let periodicPreference: { runId: string; value: boolean } | undefined;
let periodicCancellationEpoch = 0;
let committedPreference: {revision:number;value:boolean}|undefined;
const finishedRuns = new Set<string>();
const pendingNotices = new Map<string,{runId:string;expiresAt:number;notice:Record<string,unknown>}>();
function rememberNotice(id:string){sentNotices.add(id);if(sentNotices.size>2048)sentNotices.delete(sentNotices.values().next().value!);}
function cancelPending(runId:string|undefined,reason:string,type?:string){
 for(const [id,pending] of pendingNotices)if((!runId||pending.runId===runId)&&(!type||pending.notice.type===type)){
  pendingNotices.delete(id);rememberNotice(id);diagnosticLog('VOICE_DELIVERY_CANCELLED',id,reason,{runId:pending.runId,notificationType:pending.notice.type});
 }
}
let guidanceInFlight: Promise<void> | undefined;
/** Coalesce callbacks while storage is busy instead of accumulating stale speech. */
function queueGuidance(run: ActiveRun, stateOnly = false): Promise<void> {
  pendingGuidance = { run, stateOnly: stateOnly && pendingGuidance?.stateOnly !== false };
  if (!guidanceInFlight) guidanceInFlight = (async () => {
    while (pendingGuidance) {
      const next = pendingGuidance; pendingGuidance = undefined;
      await updateGuidance(next.run, next.stateOnly);
    }
  })().finally(() => { guidanceInFlight = undefined; });
  return guidanceInFlight;
}
async function updateGuidance(run: ActiveRun, stateOnly: boolean) {
  const periodicEpoch = periodicCancellationEpoch;
  if (run.endedAt || finishedRuns.has(run.id)) return;
  const native = voiceNativePort();
  if (periodicPreference?.runId !== run.id) {
    const revision = committedPreference?.revision ?? 0;
    const stored = await VoiceAnnouncement.enabled();
    // A cold read can complete after a newer durable UI write. Never let the
    // stale result overwrite that write's in-memory preference.
    periodicPreference = { runId: run.id, value: revision === (committedPreference?.revision ?? 0)
      ? stored : committedPreference!.value };
  }
  const periodic = periodicPreference.value;
  const clockSettings = await voiceClockPort.get();
  // Preference I/O may queue behind a long GPS checkpoint. Evaluate freshness
  // after that wait, so a stale observation cannot create a new stop hint.
  const now = Date.now();
  const workout = validPaceLapState(run.paceWorkout,voicePacePolicy) && run.paceWorkout.voice;
  const fixedPace = (native?.pacePeriodicVersion?.() ?? 0) >= 1;
  const schedule = fixedPace ? paceSchedule(run,voicePacePolicy) : undefined;
  if(!periodic&&!workout)cancelPending(run.id,'GUIDANCE_DISABLED');
  else{
    if(!periodic)cancelPending(run.id,'PERIODIC_DISABLED','FIVE_MINUTES');
    if(!workout)for(const type of ['KILOMETER_LAP','PACE_WARNING','WORKOUT_GOAL'])cancelPending(run.id,'WORKOUT_DISABLED',type);
  }
  if (!periodic && !workout && !clockSettings.enabled && !schedule){cancelPending(run.id,'VOICE_DISABLED');return;}
  if (hintSession.runId !== run.id) hintSession = { runId: run.id, active: false, lastAt: -Infinity, detectedAt: 0, lowSpeedAt: 0 };
  const snapshot = voiceSnapshot(run, now);
  const notices: Record<string, unknown>[] = [];
  const queuedIds=new Set<string>();
  for(const [id,pending] of pendingNotices)if(pending.runId===run.id){
    if(now>pending.expiresAt){pendingNotices.delete(id);rememberNotice(id);diagnosticLog('VOICE_DELIVERY_EXPIRED',id,'ORIGINAL_DEADLINE',{runId:run.id,notificationType:pending.notice.type,expiresAt:pending.expiresAt});}
    else{notices.push(pending.notice);queuedIds.add(id);}
  }
  const add = (id: string, type: string, message: string, at: number, ttl: number, priority: number, data: object = {}) => {
    if(finishedRuns.has(run.id)||type==='FIVE_MINUTES'&&periodicEpoch!==periodicCancellationEpoch)return;
    const key=`${run.id}:${id}`;
    if (sentNotices.has(key)||queuedIds.has(key)) return;
    if(pendingNotices.size>=2048){diagnosticLog('VOICE_DELIVERY_DEFERRED',key,'PENDING_CAPACITY',{runId:run.id});return;}
    // Source/event time is immutable evidence, not the delivery budget. A late
    // input must not create an already-expired notice. Native still cancels
    // superseded state/event indices; retry keeps this original deadline.
    const stateNotification = ['AUTO_STOP_CONFIRMED', 'AUTO_RESUME_CONFIRMED', 'BREAK', 'RESUME'].includes(type);
    const expiresAt = (stateNotification ? now : at) + ttl;
    diagnosticLog('VOICE_GENERATED', run.id + ':' + id, type, { runId: run.id, generatedAt: now, scheduledAt: at, sourceAt: at, expiresAt, minimumPaceIntervalSec: run.paceWorkout?.voiceIntervalSec ?? null });
    const notice=JSON.parse(JSON.stringify({ id: key, type, message, generatedAt: now, queuedAt: now, scheduledAt: at, expiresAt, priority, data: { ...snapshot, sourceAt: at, ...data } }));
    pendingNotices.set(key,{runId:run.id,expiresAt,notice});queuedIds.add(key);notices.push(notice);
  };
  const running = stateOf(run) === 'RUNNING' && !run.endedAt;
  const observations = (await voiceRepositoryPort.getRecentObservations(4000, now)).slice(-6).map(p => ({ ...p, accuracy: p.accuracy ?? undefined, speed: p.speed ?? undefined }));
  const candidate = (periodic || workout) && running && !!run.features?.autoStop && stopHint(observations, now);
  if (candidate && !hintSession.active) {
    hintSession.active = true;
    hintSession.detectedAt = now;
    // Consecutive low-speed suffix is an observed proxy, not physical stop time.
    const firstLow = observations.findIndex((p, i) => observations.slice(i).every(q => q.speed !== undefined && q.speed >= 0 && q.speed <= 0.35));
    hintSession.lowSpeedAt = observations[firstLow]?.timestamp ?? now;
    const timing = { lowSpeedObservedAt: hintSession.lowSpeedAt, candidateDetectedAt: now, detectionDelayMs: now - hintSession.lowSpeedAt };
    add(`hint:${now}`, 'STOP_CANDIDATE_DETECTED', '', now, 4000, 80, { ...timing, evidence: { count: observations.length, measuredSpreadMeters: Math.max(0, ...observations.flatMap(p => observations.map(q => distanceBetween(p, q)))), observations: observations.map(p => ({ timestamp: p.timestamp, speed: p.speed, accuracy: p.accuracy })), maxSpeed: 0.35, maxSpreadMeters: 2, minDurationMs: 2000, window: 'consecutive low-speed suffix' } });
    if (now - hintSession.lastAt >= 30000) {
      hintSession.lastAt = now;
      add(`hint-voice:${now}`, 'STOP_CANDIDATE_ANNOUNCED', '停止を確認しています。', now, 4000, 80, timing);
    } else add(`hint-suppressed:${now}`, 'STOP_CANDIDATE_SUPPRESSED', '', now, 4000, 80, { reason: '30-second cooldown' });
  } else if (!candidate && hintSession.active) {
    hintSession.active = false;
    add(`hint-cancel:${now}`, 'STOP_CANDIDATE_CANCELLED', '', now, 4000, 100, { reason: running ? 'movement, GPS quality, or stale observations' : 'state changed' });
  }
  (run.events ?? []).forEach((e, index) => {
    if (!periodic && !workout) return;
    if (e.state === 'AUTO_STOP' && !run.features?.autoStop || e.state === 'BREAK' && !run.features?.break) return;
    const type = e.state === 'AUTO_STOP' ? 'AUTO_STOP_CONFIRMED' : e.state === 'BREAK' ? 'BREAK' : e.source === 'sensor' ? 'AUTO_RESUME_CONFIRMED' : 'RESUME';
    add(`event:${index}:${e.timestamp}`, type, e.state === 'AUTO_STOP' ? '走行タイマーを一時停止しました。' : e.state === 'BREAK' ? '休憩します。' : e.source === 'sensor' ? '走行再開を検知しました。走行タイマーを再開します。' : '走行タイマーを再開します。', e.confirmedAt ?? e.timestamp, 15000, 100,
      { effectiveAt: e.timestamp, confirmedAt: e.confirmedAt ?? null, eventIndex: index,
        candidateId: run.diagnostics?.trace?.find(d => d.timestamp === (e.confirmedAt ?? e.timestamp) && ['STOP_CONFIRMED', 'RESUME_CONFIRMED'].includes(d.decision))?.pipeline?.candidateId ?? null,
        lastHintDetectedAt: hintSession.detectedAt || null, lastHintLowSpeedObservedAt: hintSession.lowSpeedAt || null,
        hintToConfirmationMs: hintSession.detectedAt && e.confirmedAt && e.confirmedAt >= hintSession.detectedAt && e.confirmedAt - hintSession.detectedAt <= 30000 ? e.confirmedAt - hintSession.detectedAt : null });
  });
  const batchState = `${run.id}:${candidate}:${running}:${snapshot.activeMs}:${snapshot.distanceMeters}:${schedule?.configKey ?? ''}:${schedule?.enabled ?? ''}`;
  const send = async () => {
    if (finishedRuns.has(run.id)) return;
    notices.forEach(n => { n.dispatchedAt = Date.now(); });
    // Async observation/item reads may overlap OFF or STOP. A removed
    // reservation cannot be revived by the local list captured before I/O.
    // Fixed PACE snapshots have a separate Native persistence/ACK contract.
    const dispatch=notices.splice(0).filter(notice=>
      (notice.data as {pacePeriodicSnapshot?:unknown}|undefined)?.pacePeriodicSnapshot
      ||pendingNotices.get(String(notice.id))?.notice===notice);
    if(!native?.notifyBatch)throw Error('VOICE_BATCH_UNAVAILABLE');
    await native.notifyBatch(JSON.stringify({ ...(schedule ? { paceSchedule: schedule } : {}), clock: { ...clockSettings, startedAt: Date.parse(run.startedAt) }, notices: dispatch, recovery: recoveryGuidance(run, now), cancelCandidate: !candidate, paused: !running, state: stateOf(run), goalRevision: goalRevision(run), goalRevisionIndex: run.goalChanges?.length ?? 0, latestEventIndex: (run.events?.length ?? 0) - 1, runId: run.id }));
    for(const notice of dispatch){const id=String(notice.id);if(pendingNotices.delete(id))rememberNotice(id);}
    lastBatchState = batchState;
  };
  // State feedback must leave JS before kilometer interpolation or voice-item I/O.
  if (notices.length) await send();
  if (stateOnly) {
    if (lastBatchState !== batchState) await send();
    return;
  }
  if (workout) {
    const lapKey = `${run.id}:${Math.floor(run.distanceMeters / 1000)}:${run.events?.length ?? 0}`;
    if (lapCache?.key !== lapKey) lapCache = { key: lapKey, laps: kilometerLaps(run, now, voiceDistancePolicy) };
    const clock = announcementClock(run);
    for (const lap of lapCache.laps) {
      if (clock.confirmedActiveMs >= 0 && lap.activeMs > clock.confirmedActiveMs) continue;
      // Convert the effective boundary back to wall time for expiry; never refresh old laps.
      if (sentNotices.has(`${run.id}:km:${lap.km}`)) continue;
      const wallAt = activeBoundaryWallTime(run, lap.activeMs, now);
      add(`km:${lap.km}`, 'KILOMETER_LAP', lap.message, wallAt, 30000, 70,
        { lapDistanceMeters: 1000, km: lap.km, startActiveMs: lap.startActiveMs, startBoundary: lap.startBoundary, endBoundary: lap.endBoundary, lapMs: lap.lapMs, lapSavingsSec: lap.lapSavings,
          targetLapSeconds:lap.targetLapSeconds,targetCumulativeSeconds:lap.targetCumulativeSeconds,
          cumulativeSavingsSec: lap.cumulativeSavings, distanceMeters: lap.km * 1000, activeMs: lap.activeMs,
          boundaryWallAt: wallAt, snapshotDistanceMeters: snapshot.distanceMeters, snapshotActiveMs: snapshot.activeMs });
    }
    const notice = validPaceState(run.paceWorkout,voicePacePolicy) ? run.paceWorkout.notice : undefined;
    if (notice && (notice.goal || !fixedPace)) {
      let message = notice.message;
      if (notice.paceSample) {
        let previous: PaceAnnouncementSample | undefined;
        try { previous = JSON.parse(native?.paceAnnouncementBaseline?.() ?? 'null') ?? undefined; } catch { /* First announcement if unavailable. */ }
        message = paceAnnouncementMessage(notice.paceSample, previous);
      }
      add(notice.key, notice.goal ? 'WORKOUT_GOAL' : 'PACE_WARNING', message, notice.at, 20000,
        notice.goal ? 60 : 20, notice.paceSample ? { paceSample: notice.paceSample } : {});
    }
  }
  if (schedule?.enabled) {
    // A missing cursor is a first-use handshake, not permission to reconstruct
    // old intervals using today's settings. Native persists the config epoch.
    let cursor: PacePeriodicCursor | undefined;
    try { cursor = JSON.parse(native?.pacePeriodicState?.(run.id, schedule.configKey) ?? 'null') ?? undefined; }
    catch { /* Native ledger unavailable: leave slots unacknowledged for retry. */ }
    // Preference/observation I/O may finish after this captured RUN has been
    // superseded in RAM. A drained queue does not make that older snapshot
    // current. Defer it; the already coalesced newer update owns the boundary.
    const snapshotInputAt = Math.max(run.diagnostics?.counts.GPS_OBS_LAST_TIMESTAMP ?? -Infinity,
      run.detector?.last?.timestamp ?? -Infinity, run.points.at(-1)?.timestamp ?? -Infinity);
    const newerInputApplied = (dependencies.latestInputAt?.() ?? -Infinity) > snapshotInputAt;
    if (cursor) for (const interval of pacePeriodicSnapshots(run, now, cursor, voiceDistancePolicy,voicePacePolicy,newerInputApplied || (dependencies.inputPending?.(run) ?? false))) {
      const id = `${run.id}:pace:${interval.configKey}:${interval.slot}`;
      // Do not use sentNotices here. Receipt/persistence ACK, not a JS send
      // attempt, owns deduplication and permits retry after a bridge failure.
      notices.push({ id, type: 'PACE_WARNING', message: interval.message,
        generatedAt: now, queuedAt: now, scheduledAt: interval.endAt,
        expiresAt: Number.MAX_SAFE_INTEGER, priority: 20,
        data: { ...snapshot, pacePeriodicSnapshot: interval } });
      diagnosticLog('PACE_SNAPSHOT_SUBMITTED', id, 'PACE_WARNING', { runId: run.id, submittedAt: now,
        scheduledAt: interval.endAt, sourceAt: interval.endAt, intervalStartAt: interval.startAt,
        quality: interval.quality, reason: interval.reason,
        intervalNumeric: interval.intervalNumeric, cumulativeNumeric: interval.cumulativeNumeric,
        intervalQuality: interval.intervalQuality, cumulativeQuality: interval.cumulativeQuality,
        asOfAt: interval.asOfAt, qualityReasons: interval.qualityReasons });
    }
    // Also deliver a new schedule when no slot is due yet. Without this the
    // Native fixed-cycle scheduler would never acquire its initial epoch.
    if (!notices.length) await send();
  }
  if (periodic) {
    const clock = announcementClock(run);
    const verifiedMs = clock.confirmedActiveMs < 0 ? clock.activeMs : clock.confirmedActiveMs;
    const due = Math.floor(verifiedMs / FIVE_MINUTES_MS);
    const analysis = due >= 1 && !sentNotices.has(`${run.id}:five:${due}`) ? completedLapAnalysis(run, verifiedMs, undefined, voiceDistancePolicy) : null;
    if (analysis) add(`five:${analysis.index}`, 'FIVE_MINUTES', formatAnnouncement(analysis.endMs, analysis.total.distanceMeters, analysis.lap, await VoiceAnnouncement.items(), dependencies.speedBasis),
      activeBoundaryWallTime(run, analysis.endMs, now), 20000, 40,
      { spokenWindow: 'completed 5-minute active-time lap', spokenPaceSecPerKm: analysis.lap.secondsPerKm, spokenMarathonSec: analysis.lap.projectedTimeSeconds(42195), spokenLapDurationMs: analysis.lap.durationMs, timeLapMs: analysis.endMs, timeLapDistanceMeters: analysis.lap.distanceMeters, timeLap: analysis.lap, totalAtBoundary: analysis.total });
  }
  if (notices.length || lastBatchState !== batchState) await send();
}

return VoiceAnnouncement;
}
