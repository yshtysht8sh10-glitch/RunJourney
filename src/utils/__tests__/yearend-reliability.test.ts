import { GpsObservationSession, RawLocationObservation } from '@/utils/gps-observation';
import { detectStop, stateOf } from '@/utils/run-model';
import type { ActiveRun } from '@/types/run';
import { detectorSnapshot, replayDetectorJournal, type JournalRecord } from '@/domain/detector-journal';

test.each([5100, 6000])('live admission retains sparse %sms resume evidence', interval => {
  const session = new GpsObservationSession(undefined, undefined);
  const counts = {};
  let run: ActiveRun = { id: 'synthetic-sparse', startedAt: new Date(0).toISOString(), createdAt: '', updatedAt: '',
    points: [], distanceMeters: 0, features: { autoStop: true, break: true }, events: [] };
  for (let i = 0; i <= 12; i++) {
    const timestamp = i * interval, meters = Math.max(0, i - 4) * interval / 1000 * 2;
    const raw: RawLocationObservation = { timestamp, receivedAt: timestamp + 100, latitude: 35 + meters / 111195,
      longitude: 139, speed: i <= 4 ? 0 : 2, accuracy: 5 };
    for (const input of session.ingest([raw], counts, 'background', 0)) run = detectStop(run, input.point, 'live-observation', input.window);
    if (i === 4) expect(stateOf(run)).toBe('AUTO_STOP');
  }
  expect(stateOf(run)).toBe('RUNNING');
  expect(run.events?.map(e => e.state)).toEqual(['AUTO_STOP', 'RUNNING']);
});

test.each([10000, 15000])('journal preserves %sms admission semantics, including legacy START', windowMs => {
  const session = new GpsObservationSession(undefined, undefined, windowMs);
  let run: ActiveRun = { id: 'synthetic-replay', startedAt: new Date(0).toISOString(), createdAt: '', updatedAt: '',
    points: [], distanceMeters: 0, features: { autoStop: true, break: true }, events: [],
    diagnostics: { counts: {}, entries: [], processed: 0 } };
  const records: JournalRecord[] = [];
  const emit = (kind: string, data: unknown) => records.push({ seq: records.length, kind, data, wallAt: 0, monoAt: 0 });
  emit('START', { schema: 1, algorithm: 'v4-f1476f7', run: detectorSnapshot(run),
    ...(windowMs === 15000 ? { observationWindowMs: windowMs } : {}) });
  for (let i = 0; i <= 12; i++) {
    const timestamp = i * 5100, meters = Math.max(0, i - 4) * 10.2;
    const raw: RawLocationObservation = { timestamp, receivedAt: timestamp, latitude: 35 + meters / 111195,
      longitude: 139, speed: i <= 4 ? 0 : 2, accuracy: 5 };
    emit('INPUT', { before: detectorSnapshot(run), raws: [raw], appState: 'background' });
    const counts = { ...run.diagnostics!.counts };
    const admissions: unknown[] = [];
    const incoming = session.ingest([raw], counts, 'background', 0, entry => admissions.push(entry));
    run = { ...run, diagnostics: { ...run.diagnostics!, counts } };
    emit('ADMISSION', { entries: admissions });
    for (const input of incoming) {
      run = detectorSnapshot(detectStop(run, input.point, 'live-observation', input.window));
      emit('OUTPUT', { input, after: run });
    }
    emit('BATCH_END', { after: run });
  }
  emit('END', { after: run, inputs: 13, evaluations: 13, batches: 13 });
  expect(replayDetectorJournal(records)).toEqual({ complete: true, inputs: 13, evaluations: 13, batches: 13, mismatches: [] });
  expect(stateOf(run)).toBe(windowMs === 10000 ? 'AUTO_STOP' : 'RUNNING');
});
