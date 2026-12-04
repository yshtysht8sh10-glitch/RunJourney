import { CYCLING_PROFILE, RUNNING_PROFILE } from '@/domain/measurement-profile';
import { createPaceAdvancer, createPaceWorkout, DEFAULT_PACE_SETTINGS, windowPace } from '@/domain/pace-workout';
import { pacePeriodicSnapshots } from '@/domain/pace-periodic';
import { paceEvidence } from '@/domain/pace-evidence';
import type { ActiveRun } from '@/types/run';
const start = 1800000000000;
function fixture(speed: number): ActiveRun {
  return { id: 'same-id', startedAt: new Date(start).toISOString(), createdAt: '', updatedAt: '',
    distanceMeters: speed * 60, features: { autoStop: false, break: true },
    paceWorkout: createPaceWorkout({ ...DEFAULT_PACE_SETTINGS, enabled: true, voice: true, voiceIntervalSec: 60 }, start),
    points: Array.from({ length: 13 }, (_, i) => ({ timestamp: start + i * 5000, latitude: 35 + i * 5 * speed / 111195,
      longitude: 139, accuracy: 5, speed })) };
}

test('Cycling PACE window and fixed snapshots share the admitted distance without relaxing Running', () => {
  const run = fixture(20), before = JSON.stringify(run), now = start + 75000, cursor = { acceptedThrough: 0, activeFromMs: start };
  expect(windowPace(run.points, start + 60000, start, CYCLING_PROFILE.distance).pace).toBeCloseTo(50, 2);
  expect(windowPace(run.points, start + 60000, start).pace).toBeNull();
  const [cycling] = pacePeriodicSnapshots(run, now, cursor, CYCLING_PROFILE.distance);
  expect(cycling).toMatchObject({ intervalNumeric: true, cumulativeNumeric: true });
  expect(cycling.distanceMeters).toBeCloseTo(1200, 0);
  expect(cycling.savingsSec).toBeCloseTo(390, 0);
  expect(pacePeriodicSnapshots(run, now, cursor)).toEqual(pacePeriodicSnapshots(run, now, cursor, RUNNING_PROFILE.distance));
  expect(pacePeriodicSnapshots(run, now, cursor)[0].cumulativeNumeric).toBe(false);
  expect(JSON.stringify(run)).toBe(before);
});

test('same-ID advancers retain independent warmup epochs', () => {
  const a = createPaceAdvancer(RUNNING_PROFILE.distance), b = createPaceAdvancer(CYCLING_PROFILE.distance), run = fixture(3);
  a(run, start); b(run, start + 10000);
  expect(a(run, start + 30000).paceWorkout?.currentPace).toBeCloseTo(1000 / 3, 2);
  expect(b(run, start + 30000).paceWorkout?.currentPace).toBeNull();
});

test('Cycling evidence excludes a long gap rather than inventing missing distance', () => {
  const run = fixture(20); run.points = run.points.filter((_, i) => [0, 1, 6, 7].includes(i));
  const evidence = paceEvidence(run, start + 35000, 375, CYCLING_PROFILE.distance).boundary(start + 35000);
  expect(evidence.meters).toBeCloseTo(200, 0);
  expect(evidence.warnings).toContain('GPS_GAP');
});
