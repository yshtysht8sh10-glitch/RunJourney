import * as Crypto from 'expo-crypto';

import { RunRepository } from '@/repositories/run-repository';
import { LOCATION_TASK_NAME } from '@/tasks/location-task';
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
import { RUNNING_PROFILE } from '@/domain/measurement-profile';
import { createActivityGps } from './activity-gps';

const gps = createActivityGps(RUNNING_PROFILE, LOCATION_TASK_NAME);

let startInFlight: Promise<ActiveRun> | null = null;
let stopInFlight: Promise<RunRecord | null> | null = null;
let lastFinished: RunRecord | null = null;
let manualStopAt: string | null = null;
type FinishListener = (record: RunRecord | null, error?: unknown) => void;
const finishListeners = new Set<FinishListener>();

async function startLocationTask(): Promise<void> {
  if (await gps.shouldRefresh(isStandaloneTest())) {
    const active = await RunRepository.getActiveRun();
    await gps.start(isStandaloneTest(), !!active?.features?.autoStop);
    if (active) { SensorDiagnostics.runId = active.id; SensorDiagnostics.begin(active.id); }
  }
}

export const RunService = {
  startRun(): Promise<ActiveRun> {
    if (!startInFlight) startInFlight = RunService.startRunOnce().finally(() => { startInFlight = null; });
    return startInFlight;
  },
  async startRunOnce(): Promise<ActiveRun> {
    await gps.assertAvailable();
    await gps.requestPermissions();
    // Evidence/settings precede any ordinary DB open on new activity builds.
    const guarded = measurementOwnershipAvailable();
    const top = guarded ? await TopSettingsRepository.get() : null;
    const existing = await RunRepository.getActiveRun();
    const pendingOwner = guarded ? await MeasurementSessions.forStart('running') : null;
    if (existing) {
      if (existing.endedAt) throw new Error('終了した記録の保存を再試行してください。');
      if (guarded) await MeasurementSessions.activate(await MeasurementSessions.ensure('running', existing.id, Date.parse(existing.startedAt)));
      await startLocationTask();
      if (existing.finishGoal?.kind === 'time') FinishClock.start(() => RunService.checkGoal());
      await VoiceAnnouncement.restore(existing);
      await VoiceAnnouncement.started(existing);
      void AdaptiveAudio.start(existing.id, !!existing.paceWorkout?.voice);
      return existing;
    }

    if (top && !top.assistantEnabled) throw Error('ランニングを開始するには運動アシスタントをONにしてください');
    if (pendingOwner && pendingOwner.status !== 'STARTING') throw Error('計測所有権に対応する記録がありません。新規開始せず確認してください');
    const now = new Date(pendingOwner?.startedAt ?? Date.now()).toISOString();
    const finishGoal = await FinishSettings.get();
    // Guidance must never prevent START if its preferences are unavailable.
    let paceWorkout: ActiveRun['paceWorkout'];
    try { paceWorkout = createPaceWorkout(await PaceSettingsRepository.get(), Date.parse(now)); }
    catch (error) { console.warn('Pace settings unavailable', error); }
    const active: ActiveRun = {
      id: pendingOwner?.sessionId ?? Crypto.randomUUID(),
      startedAt: now,
      distanceMeters: 0,
      finishGoal,
      startClockSettings: await ClockSettingsRepository.get(),
      points: [],
      ...(paceWorkout ? { paceWorkout } : {}),
      features: await RunSettings.get(),
      events: [],
      ...(isStandaloneTest() ? { diagnostics: { entries: [], counts: {}, processed: 0 } } : {}),
      createdAt: now,
      updatedAt: now,
    };
    const owner = guarded ? await MeasurementSessions.ensure('running', active.id, Date.parse(now)) : null;
    await RunRepository.saveActiveRun(active);
    if (owner) await MeasurementSessions.activate(owner);
    lastFinished = null;
    if (finishGoal.kind === 'time') FinishClock.start(() => RunService.checkGoal());
    try {
      await startLocationTask();
      await VoiceAnnouncement.restore(active);
      await VoiceAnnouncement.started(active);
      void AdaptiveAudio.start(active.id, !!active.paceWorkout?.voice);
      return active;
    } catch (error) {
      // START was durably committed. Preserve it if GPS/voice startup fails;
      // a restart/retry must not erase a run that may already have received fixes.
      throw error;
    }
  },

  async restoreActiveRun(): Promise<ActiveRun | null> {
    const active = await RunRepository.getActiveRun();
    if (!active) return null;
    if (active.endedAt) return active;
    if (measurementOwnershipAvailable()) await MeasurementSessions.activate(await MeasurementSessions.ensure('running', active.id, Date.parse(active.startedAt)));
    if (active.finishGoal?.kind === 'time') FinishClock.start(() => RunService.checkGoal());
    await VoiceAnnouncement.restore(active);
    void AdaptiveAudio.start(active.id, !!active.paceWorkout?.voice);

    if (await gps.canRestore()) {
      try {
        await startLocationTask();
      } catch {
        // Keep and display the persisted draft even if the OS cannot restart GPS yet.
      }
    }
    return RunRepository.getActiveRun();
  },

  getActiveRun(): Promise<ActiveRun | null> {
    return RunRepository.getActiveRun();
  },

  getHistory(): Promise<RunRecord[]> {
    return RunRepository.getRuns();
  },
  async getHistoryPage(limit = 100, offset = 0): Promise<RunHistoryItem[]> {
    return (await RunRepository.getHistoryPage(limit, offset)).map(row => ({
      id: row.id, startedAt: row.started_at, endedAt: row.ended_at!, distanceMeters: row.effective_distance,
      activeRunningTime: row.effective_time, kmPerHour: row.effective_time > 0 && row.effective_distance > 0 ? row.effective_distance / row.effective_time * 3600 : null,
    }));
  },

  async updateFinishGoal(runId: string, goal: FinishGoal, autoEnabled: boolean) {
    const run = await RunRepository.updateFinishGoal(runId, goal, autoEnabled);
    if (goal.kind === 'time' && autoEnabled) FinishClock.start(() => RunService.checkGoal());
    else FinishClock.stop();
    await VoiceAnnouncement.goalChanged(run);
    void VoiceAnnouncement.beforeGoal(run);
    return run;
  },

  async breakRun() {
    const run = await RunRepository.transition('BREAK', Date.now());
    if (run) await VoiceAnnouncement.updateRun(run);
    return run;
  },
  async resumeRun() {
    const run = await RunRepository.transition('RUNNING', Date.now());
    if (run) await VoiceAnnouncement.updateRun(run);
    return run;
  },

  subscribeFinish(listener: FinishListener) { finishListeners.add(listener); return () => { finishListeners.delete(listener); }; },
  async checkGoal(run?: ActiveRun | null): Promise<RunRecord | null> {
    const active = run ?? await RunRepository.getActiveRun();
    if (!active || active.endedAt) return null;
    if (!goalAchievement(active, Date.now())) { void VoiceAnnouncement.beforeGoal(active); return null; }
    return RunService.stopRun(true, active.id);
  },
  stopRun(automatic = false, expectedId?: string): Promise<RunRecord | null> {
    if (stopInFlight) {
      if (!automatic) manualStopAt ??= new Date().toISOString();
      completionLog('JOIN_IN_FLIGHT', { automatic, expectedId }); return stopInFlight;
    }
    const endedAt = new Date().toISOString();
    if (measurementOwnershipAvailable()) MeasurementSessions.requestInputStop('running');
    manualStopAt = automatic ? null : endedAt;
    completionLog('FINISH_STARTED', { automatic, expectedId, requestedAt: endedAt });
    stopInFlight = (async () => {
      const owner = measurementOwnershipAvailable() ? await MeasurementSessions.reconcile() : null;
      if (owner && owner.purpose !== 'running') throw Error('別用途の計測中です。ランニングの終了操作はできません');
      if (owner) await MeasurementSessions.closeInputs(owner);
      let frozen = await RunRepository.prepareFinish(endedAt, automatic, expectedId);
      // A newly confirmed stop can retract a provisional time-goal result.
      // A concurrent, explicit manual STOP must still be honored in that case.
      if (!frozen && manualStopAt) frozen = await RunRepository.prepareFinish(manualStopAt, false, expectedId);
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
      FinishClock.stop();
      VoiceAnnouncement.stop(frozen.id);
      AdaptiveAudio.finish(frozen.id);
      await gps.stop();
      SensorDiagnostics.end(frozen.id);
      const saved = await RunRepository.finishActiveRun(frozen.endedAt!);
      if (saved) {
        lastFinished = saved;
        if (owner) await MeasurementSessions.finish(owner);
        completionLog('SAVE_SUCCEEDED', { runId: saved.id, endedAt: saved.endedAt, voiceEventId: saved.achievement ? `${saved.id}:finish` : null });
        // Neither listeners nor speech can turn committed history into a save failure.
        for (const listener of finishListeners) { try { listener(saved); } catch { /* UI isolated */ } }
        // Enqueue results after durable save; never wait for synthesis/playback.
        try { await VoiceAnnouncement.finished(saved); }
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
