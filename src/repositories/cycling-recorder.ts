import {CyclingDetectorJournal} from '@/services/cycling-detector-journal';
import {cyclingRestoreMaintenance} from '@/services/restore-maintenance';
import { CYCLING_PROFILE } from '@/domain/measurement-profile';
import type { RawLocationObservation } from '@/utils/gps-observation';
import { stateOf } from '@/utils/run-model';
import type { ActiveRun } from '@/types/run';
import type { SqliteStore } from './sqlite-store';
import { createActivityRepository } from './activity-repository';
import { type CyclingSettings, validateCyclingSettings } from './cycling-settings';

export type CyclingDraft = ActiveRun & { cyclingSettings: CyclingSettings };
/** Compatibility API only. The shared repository owns every decision and write.
 * lastView is a UI snapshot, never a second recorder or source of persistence. */
export class CyclingRecorder {
  readonly repository: ReturnType<typeof createActivityRepository>;
  private lastView: CyclingDraft | null = null;
  constructor(open: () => Promise<SqliteStore>) {
    this.repository = createActivityRepository(open, { profile: CYCLING_PROFILE,journal:CyclingDetectorJournal, restoreGuard:cyclingRestoreMaintenance,
      validateActive: run => { validateCyclingSettings((run as CyclingDraft).cyclingSettings); } });
  }
  private view(run: ActiveRun | null) { this.lastView = run as CyclingDraft | null; return this.lastView; }
  async getActive() { return this.view(await this.repository.getActiveRun()); }
  async create(id: string, startedAt: string, settings: CyclingSettings) {
    const fixed = validateCyclingSettings(settings);
    const run: CyclingDraft = { id, startedAt, createdAt: startedAt, updatedAt: startedAt, distanceMeters: 0,
      points: [], events: [], features: { autoStop: fixed.autoStop, break: true }, cyclingSettings: fixed,
      diagnostics: { entries: [], counts: {}, processed: 0 } };
    return this.view(await this.repository.createActiveRun(run))!;
  }
  async ingest(raws: RawLocationObservation[], appState = 'unknown', deferCheckpoint = false) {
    const active = this.view(await this.repository.appendActiveObservations(raws, appState));
    if (!deferCheckpoint) await this.repository.flushCheckpoint(); return active;
  }
  async pause(paused: boolean, at: number) { return this.view(await this.repository.transition(paused ? 'BREAK' : 'RUNNING', at)); }
  async prepareFinish(at: string) {
    const active = await this.getActive(); if (!active) return null;
    const end = Date.parse(at);
    if (!Number.isFinite(end) || end < Date.parse(active.startedAt)) throw Error('終了時刻が不正です');
    return this.view(await this.repository.prepareFinish(at, false, active.id));
  }
  async finish() {
    const active = await this.getActive(); if (!active) return null;
    if (!active.endedAt) throw Error('保存前に計測終了を確定してください');
    const saved = await this.repository.finishActiveRun(active.endedAt); this.lastView = null; return saved;
  }
  get currentState() { return this.lastView ? stateOf(this.lastView) : null; }
  get latestPoint() { return this.repository.latestObservationPoint(); }
}
