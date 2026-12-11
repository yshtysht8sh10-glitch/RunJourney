import * as Crypto from 'expo-crypto';

import { RunRepository } from '@/repositories/run-repository';
import { ActiveRun, RunHistoryItem, RunRecord } from '@/types/run';
import { RunSettings } from '@/repositories/run-settings';
import { VoiceAnnouncement } from '@/services/voice-announcement';
import { isStandaloneTest } from '@/utils/build';
import { PaceSettingsRepository } from '@/repositories/pace-settings';
import { createPaceWorkout } from '@/domain/pace-workout';
import { ClockSettingsRepository } from '@/repositories/clock-settings';
import { FinishSettings } from '@/repositories/finish-settings';
import { type FinishGoal, goalAchievement } from '@/domain/finish-goal';
import { AdaptiveAudio } from '@/services/adaptive-audio';
import { FinishClock } from '@/services/finish-clock';
import { completionLog } from '@/services/completion-log';
import { SensorDiagnostics } from '@/services/sensor-diagnostics';
import { MeasurementSessions, measurementOwnershipAvailable } from './measurement-sessions';
import { TopSettingsRepository } from '@/repositories/top-settings';
import type { MeasurementProfile } from '@/domain/measurement-profile';
import { createActivityGps } from './activity-gps';

export type ActivityServiceDependencies = {
 profile: MeasurementProfile;
 gps: ReturnType<typeof createActivityGps>;
 repository: typeof RunRepository;
 runSettings: typeof RunSettings;
 voice: Pick<typeof VoiceAnnouncement,'restore'|'started'|'finished'|'goalChanged'|'beforeGoal'|'updateRun'> & {stop(runId?:string):void|Promise<void>};
 paceSettings: typeof PaceSettingsRepository;
 clockSettings: typeof ClockSettingsRepository;
 finishSettings: typeof FinishSettings;
 audio: typeof AdaptiveAudio;
 finishClock: typeof FinishClock;
 sensors: Pick<typeof SensorDiagnostics,'runId'|'begin'|'end'> | null;
 topSettings: typeof TopSettingsRepository;
 initializeRun?: (run: ActiveRun) => Promise<ActiveRun>;
};
/** One fixed activity owns the service state and data ports for its entire lifetime. */
export function createActivityService(dependencies: ActivityServiceDependencies) {
 const { profile, gps, repository: serviceRepositoryPort, runSettings: serviceRunSettingsPort,
   voice: serviceVoicePort, paceSettings: servicePaceSettingsPort, clockSettings: serviceClockSettingsPort,
   finishSettings: serviceFinishSettingsPort, audio: serviceAudioPort, finishClock: serviceFinishClockPort,
   sensors: serviceSensorPort, topSettings: serviceTopSettingsPort } = dependencies;
 if(profile.purpose==='generic'||!profile.features.history)throw Error('運動記録用の計測サービスが必要です');
 const purpose=profile.purpose;
 const label=purpose==='cycling'?'サイクリング':'ランニング';


let startInFlight: Promise<ActiveRun> | null = null;
let stopInFlight: Promise<RunRecord | null> | null = null;
let lastFinished: RunRecord | null = null;
let manualStopAt: string | null = null;
type FinishListener = (record: RunRecord | null, error?: unknown) => void;
const finishListeners = new Set<FinishListener>();

async function startLocationTask(): Promise<void> {
  if (await gps.shouldRefresh(isStandaloneTest())) {
    const active = await serviceRepositoryPort.getActiveRun();
    await gps.start(isStandaloneTest(), !!active?.features?.autoStop);
    if (active && serviceSensorPort) { serviceSensorPort.runId = active.id; serviceSensorPort.begin(active.id); }
  }
}

const RunService = {
  startRun(): Promise<ActiveRun> {
    if (!startInFlight) startInFlight = RunService.startRunOnce().finally(() => { startInFlight = null; });
    return startInFlight;
  },
  async startRunOnce(): Promise<ActiveRun> {
    await gps.assertAvailable();
    await gps.requestPermissions();
    // Evidence/settings precede any ordinary DB open on new activity builds.
    const guarded = measurementOwnershipAvailable();
    if(purpose==='cycling'&&!guarded)throw Error('このAPKはサイクリング計測に未対応です');
    const top = guarded ? await serviceTopSettingsPort.get() : null;
    const existing = await serviceRepositoryPort.getActiveRun();
    const pendingOwner = guarded ? await MeasurementSessions.forStart(purpose) : null;
    if (existing) {
      if (existing.endedAt) throw new Error('終了した記録の保存を再試行してください。');
      if (guarded) await MeasurementSessions.activate(await MeasurementSessions.ensure(purpose, existing.id, Date.parse(existing.startedAt)));
      await startLocationTask();
      if (existing.finishGoal?.kind === 'time') serviceFinishClockPort.start(() => RunService.checkGoal());
      await serviceVoicePort.restore(existing);
      await serviceVoicePort.started(existing);
      void serviceAudioPort.start(existing.id, !!existing.paceWorkout?.voice);
      return existing;
    }

    if (top && !top.assistantEnabled) throw Error(`${label}を開始するには運動アシスタントをONにしてください`);
    if (pendingOwner && pendingOwner.status !== 'STARTING') throw Error('計測所有権に対応する記録がありません。新規開始せず確認してください');
    const now = new Date(pendingOwner?.startedAt ?? Date.now()).toISOString();
    const finishGoal = await serviceFinishSettingsPort.get();
    // Guidance must never prevent START if its preferences are unavailable.
    let paceWorkout: ActiveRun['paceWorkout'];
    try { paceWorkout = createPaceWorkout(await servicePaceSettingsPort.get(), Date.parse(now),dependencies.profile.pace); }
    catch (error) { console.warn('Pace settings unavailable', error); }
    let active: ActiveRun = {
      id: pendingOwner?.sessionId ?? Crypto.randomUUID(),
      startedAt: now,
      distanceMeters: 0,
      finishGoal,
      startClockSettings: await serviceClockSettingsPort.get(),
      points: [],
      ...(paceWorkout ? { paceWorkout } : {}),
      features: await serviceRunSettingsPort.get(),
      events: [],
      ...(isStandaloneTest() ? { diagnostics: { entries: [], counts: {}, processed: 0 } } : {}),
      createdAt: now,
      updatedAt: now,
    };
    if(dependencies.initializeRun){
      const identity={id:active.id,startedAt:active.startedAt};
      const initialized=await dependencies.initializeRun(active);
      if(initialized.id!==identity.id||initialized.startedAt!==identity.startedAt)throw Error('計測開始時の保存先・識別情報を変更できません');
      active=initialized;
    }
    const owner = guarded ? await MeasurementSessions.ensure(purpose, active.id, Date.parse(now)) : null;
    // The initial read precedes settings I/O. Another writer may have committed
    // a draft meanwhile, even with the same session ID. Creation must be atomic.
    await serviceRepositoryPort.createActiveRun(active);
    if (owner) await MeasurementSessions.activate(owner);
    lastFinished = null;
    if (finishGoal.kind === 'time') serviceFinishClockPort.start(() => RunService.checkGoal());
    try {
      await startLocationTask();
      await serviceVoicePort.restore(active);
      await serviceVoicePort.started(active);
      void serviceAudioPort.start(active.id, !!active.paceWorkout?.voice);
      return active;
    } catch (error) {
      // START was durably committed. Preserve it if GPS/voice startup fails;
      // a restart/retry must not erase a run that may already have received fixes.
      throw error;
    }
  },

  async restoreActiveRun(): Promise<ActiveRun | null> {
    const active = await serviceRepositoryPort.getActiveRun();
    if (!active) return null;
    if (active.endedAt) return active;
    if(purpose==='cycling'&&!measurementOwnershipAvailable())throw Error('このAPKはサイクリング計測に未対応です');
    if (measurementOwnershipAvailable()) await MeasurementSessions.activate(await MeasurementSessions.ensure(purpose, active.id, Date.parse(active.startedAt)));
    if (active.finishGoal?.kind === 'time') serviceFinishClockPort.start(() => RunService.checkGoal());
    await serviceVoicePort.restore(active);
    void serviceAudioPort.start(active.id, !!active.paceWorkout?.voice);

    if (await gps.canRestore()) {
      try {
        await startLocationTask();
      } catch {
        // Keep and display the persisted draft even if the OS cannot restart GPS yet.
      }
    }
    return serviceRepositoryPort.getActiveRun();
  },

  getActiveRun(): Promise<ActiveRun | null> {
    return serviceRepositoryPort.getActiveRun();
  },

  getHistory(): Promise<RunRecord[]> {
    return serviceRepositoryPort.getRuns();
  },
  async getHistoryPage(limit = 100, offset = 0): Promise<RunHistoryItem[]> {
    return (await serviceRepositoryPort.getHistoryPage(limit, offset)).map(row => ({
      id: row.id, startedAt: row.started_at, endedAt: row.ended_at!, distanceMeters: row.effective_distance,
      activeRunningTime: row.effective_time, kmPerHour: row.effective_time > 0 && row.effective_distance > 0 ? row.effective_distance / row.effective_time * 3600 : null,
    }));
  },

  async updateFinishGoal(runId: string, goal: FinishGoal, autoEnabled: boolean) {
    const run = await serviceRepositoryPort.updateFinishGoal(runId, goal, autoEnabled);
    if (goal.kind === 'time' && autoEnabled) serviceFinishClockPort.start(() => RunService.checkGoal());
    else serviceFinishClockPort.stop();
    await serviceVoicePort.goalChanged(run);
    void serviceVoicePort.beforeGoal(run);
    return run;
  },

  async breakRun() {
    const run = await serviceRepositoryPort.transition('BREAK', Date.now());
    if (run) await serviceVoicePort.updateRun(run);
    return run;
  },
  async resumeRun() {
    const run = await serviceRepositoryPort.transition('RUNNING', Date.now());
    if (run) await serviceVoicePort.updateRun(run);
    return run;
  },

  subscribeFinish(listener: FinishListener) { finishListeners.add(listener); return () => { finishListeners.delete(listener); }; },
  async checkGoal(run?: ActiveRun | null): Promise<RunRecord | null> {
    const active = run ?? await serviceRepositoryPort.getActiveRun();
    if (!active || active.endedAt) return null;
    if (!goalAchievement(active, Date.now(), profile.distance)) { void serviceVoicePort.beforeGoal(active); return null; }
    return RunService.stopRun(true, active.id);
  },
  stopRun(automatic = false, expectedId?: string): Promise<RunRecord | null> {
    if (stopInFlight) {
      if (!automatic) manualStopAt ??= new Date().toISOString();
      completionLog('JOIN_IN_FLIGHT', { automatic, expectedId }); return stopInFlight;
    }
    const endedAt = new Date().toISOString();
    if (measurementOwnershipAvailable()) MeasurementSessions.requestInputStop(purpose);
    manualStopAt = automatic ? null : endedAt;
    completionLog('FINISH_STARTED', { automatic, expectedId, requestedAt: endedAt });
    stopInFlight = (async () => {
      const owner = measurementOwnershipAvailable() ? await MeasurementSessions.reconcile() : null;
      if (owner && owner.purpose !== purpose) throw Error(`別用途の計測中です。${label}の終了操作はできません`);
      if (owner) await MeasurementSessions.closeInputs(owner);
      let frozen = await serviceRepositoryPort.prepareFinish(endedAt, automatic, expectedId);
      // A newly confirmed stop can retract a provisional time-goal result.
      // A concurrent, explicit manual STOP must still be honored in that case.
      if (!frozen && manualStopAt) frozen = await serviceRepositoryPort.prepareFinish(manualStopAt, false, expectedId);
      if (!frozen) {
        if (owner && !manualStopAt) MeasurementSessions.reopenInputs(owner);
        if (owner && lastFinished?.id === owner.sessionId) {
          await MeasurementSessions.freeze(owner);
          await gps.stop();
          await MeasurementSessions.finish(owner);
        }
        return lastFinished;
      }
      if (owner) await MeasurementSessions.freeze(owner);
      completionLog('FROZEN', { runId: frozen.id, finishGoal: frozen.finishGoal ?? { kind: 'manual' }, achievement: frozen.achievement,
        state: frozen.events?.at(-1)?.state ?? 'RUNNING', endedAt: frozen.endedAt, distanceMeters: frozen.distanceMeters });
      serviceFinishClockPort.stop();
      // Scoped bridges enqueue asynchronously. Drain delivery before releasing
      // this owner; speech failure cannot cancel a durable RUN save.
      const stopped=serviceVoicePort.stop(frozen.id);
      if(stopped)try { await stopped; }
      catch(error){console.warn('Voice stop failed; recording retained',error);}
      serviceAudioPort.finish(frozen.id);
      await gps.stop();
      serviceSensorPort?.end(frozen.id);
      const saved = await serviceRepositoryPort.finishActiveRun(frozen.endedAt!);
      if (saved) {
        lastFinished = saved;
        if (owner) await MeasurementSessions.finish(owner);
        completionLog('SAVE_SUCCEEDED', { runId: saved.id, endedAt: saved.endedAt, voiceEventId: saved.achievement ? `${saved.id}:finish` : null });
        // Neither listeners nor speech can turn committed history into a save failure.
        for (const listener of finishListeners) { try { listener(saved); } catch { /* UI isolated */ } }
        // Enqueue results after durable save; never wait for synthesis/playback.
        try { await serviceVoicePort.finished(saved); }
        catch (error) { console.warn('Finish speech failed; history saved', error); }
      }
      return saved;
    })().catch(error => {
      completionLog('FINISH_FAILED', { automatic, expectedId, error: String(error) });
      for (const listener of finishListeners) { try { listener(null, error); } catch { /* UI isolated */ } }
      throw error;
    }).finally(() => { stopInFlight = null; });
    return stopInFlight;
  },
};

return RunService;
}
