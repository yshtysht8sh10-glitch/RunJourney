import * as Crypto from 'expo-crypto';
import { CYCLING_PROFILE } from '@/domain/measurement-profile';
import { CyclingRepository } from '@/repositories/cycling-repository';
import { CyclingSettingsRepository } from '@/repositories/cycling-settings';
import { TopSettingsRepository } from '@/repositories/top-settings';
import { CYCLING_LOCATION_TASK_NAME } from '@/tasks/cycling-location-task';
import { MeasurementSessions, measurementOwnershipAvailable } from './measurement-sessions';
import { CyclingVoice } from './cycling-voice';
import { createActivityGps } from './activity-gps';
import type { CyclingDraft } from '@/repositories/cycling-recorder';
import type { RunRecord } from '@/types/run';

let starting: Promise<CyclingDraft> | null = null;
let stopping: Promise<RunRecord | null> | null = null;
let lastSaved: RunRecord | null = null;
const gps = createActivityGps(CYCLING_PROFILE, CYCLING_LOCATION_TASK_NAME);
async function startGps() { if (await gps.shouldRefresh(false)) await gps.start(false); }
export const CyclingService = {
  start(): Promise<CyclingDraft> {
    if (starting) return starting;
    starting = (async () => {
      if (!measurementOwnershipAvailable()) throw Error('このAPKはサイクリング計測に未対応です');
      const top = await TopSettingsRepository.get();
      if (!top.assistantEnabled) throw Error('運動アシスタントをONにしてください');
      await gps.assertAvailable();
      await gps.requestPermissions();
      const owner = await MeasurementSessions.forStart('cycling');
      let active = await CyclingRepository.getActive();
      if (active?.endedAt) throw Error('終了したサイクリングの保存を再試行してください');
      if (!active) {
        if (owner && owner.status !== 'STARTING') throw Error('所有権と記録が一致しません。新規開始せず確認してください');
        const id = owner?.sessionId ?? Crypto.randomUUID(), at = owner?.startedAt ?? Date.now();
        const fixed = await MeasurementSessions.ensure('cycling', id, at);
        active = await CyclingRepository.create(id, new Date(at).toISOString(), await CyclingSettingsRepository.get());
        await MeasurementSessions.activate(fixed);
      } else await MeasurementSessions.activate(await MeasurementSessions.ensure('cycling', active.id, Date.parse(active.startedAt)));
      await startGps(); lastSaved = null;
      void CyclingVoice.update(active,Date.now(),true).catch(error => console.warn('Cycling voice unavailable; GPS retained', error));
      return active;
    })().finally(() => { starting = null; }); return starting;
  },
  getActive: () => CyclingRepository.getActive(),
  async restore() {
    if (!measurementOwnershipAvailable()) throw Error('サイクリングに対応するTest APKが必要です');
    const active = await CyclingRepository.getActive(); if (!active || active.endedAt) return active;
    await MeasurementSessions.activate(await MeasurementSessions.ensure('cycling', active.id, Date.parse(active.startedAt)));
    if (!(await gps.canRestore())) throw Error('未終了記録を保持しています。GPS権限を確認してください');
    await startGps(); void CyclingVoice.update(active).catch(() => undefined); return active;
  },
  async pause(paused: boolean) {
    const active = await MeasurementSessions.withInput('cycling', () => CyclingRepository.pause(paused, Date.now()));
    if (active) void CyclingVoice.update(active).catch(() => undefined); return active;
  },
  stop(): Promise<RunRecord | null> {
    if (stopping) return stopping;
    const endedAt = new Date().toISOString();
    MeasurementSessions.requestInputStop('cycling');
    stopping = (async () => {
      const owner = await MeasurementSessions.reconcile();
      if (!owner) return lastSaved;
      if (owner.purpose !== 'cycling') throw Error('別用途の計測を終了することはできません');
      await MeasurementSessions.freeze(owner);
      const frozen = await CyclingRepository.prepareFinish(endedAt);
      if (!frozen) {
        if (lastSaved?.id !== owner.sessionId) throw Error('未終了記録を確認できません。所有権を保持しています');
      }
      await gps.stop();
      if (frozen) {
        lastSaved = await CyclingRepository.finish();
        // Audio failure cannot roll back committed history or block normal GPS shutdown.
        await CyclingVoice.stop(frozen).catch(error => console.warn('Cycling voice stop failed; history saved', error));
      }
      await MeasurementSessions.finish(owner);
      if(frozen&&lastSaved)await CyclingVoice.finished(lastSaved).catch(error=>console.warn('Cycling finish voice unavailable; history saved',error));
      return lastSaved;
    })().finally(() => { stopping = null; }); return stopping;
  },
};
