import { CYCLING_PROFILE, RUNNING_PROFILE } from '@/domain/measurement-profile';
import { sourceFromRun } from '@/domain/pages';
import { pagedDistanceLaps, pagedLapAnalysis } from '@/domain/paged-analysis';
import { dailyDistances, journey, runMetrics, statistics, streak } from '@/domain/review';
import { recoveryAnalysis } from '@/domain/recovery-analysis';
import type { RunRecord } from '@/types/run';
const policy = CYCLING_PROFILE.distance;
const start = Date.parse('2026-12-04T00:00:00Z');
const fixture = (): RunRecord => ({ id: 'synthetic-policy', startedAt: new Date(start).toISOString(),
  endedAt: new Date(start + 1200000).toISOString(), createdAt: '', updatedAt: '', distanceMeters: 24000,
  points: Array.from({ length: 241 }, (_, i) => ({ timestamp: start + i * 5000,
    latitude: 35 + i * 100 / 111195, longitude: 139, accuracy: 5, speed: 20 })) });

test('whole-record, metadata and paged time/distance laps share the same Cycling policy', async () => {
  const run = fixture(), before = JSON.stringify(run), source = sourceFromRun(run, policy);
  const summary = await source.summary(), whole = runMetrics(run, policy);
  expect(summary.distanceMeters).toBeCloseTo(24000, 0);
  expect(whole.distanceMeters).toBe(summary.distanceMeters);
  const time = await pagedLapAnalysis(source, undefined, policy);
  const distance = await pagedDistanceLaps(source, 1000, policy);
  expect(time.laps.reduce((s, lap) => s + lap.distanceMeters, 0)).toBeCloseTo(whole.distanceMeters, 6);
  expect(distance.reduce((s, lap) => s + lap.distanceMeters, 0)).toBeCloseTo(whole.distanceMeters, 6);
  expect((await sourceFromRun(run).summary()).distanceMeters).toBe(0);
  expect(runMetrics(run).distanceMeters).toBe(runMetrics(run, RUNNING_PROFILE.distance).distanceMeters);
  expect(JSON.stringify(run)).toBe(before);
});

test('statistics, calendar, journey, streak and recovery half metrics receive the activity policy', () => {
  const run = fixture(), before = JSON.stringify(run), total = statistics([run], policy);
  expect(total.distanceMeters).toBeCloseTo(24000, 0);
  expect(statistics([run]).distanceMeters).toBe(0);
  expect([...dailyDistances([run], 'Asia/Tokyo', policy).values()][0]).toBe(total.distanceMeters);
  expect(journey([run], undefined, policy).actualKm).toBeCloseTo(24, 3);
  expect(streak([run], { now: start, distancePolicy: policy }).todayAchieved).toBe(true);
  expect(streak([run], { now: start }).todayAchieved).toBe(false);
  expect(recoveryAnalysis([], run, false, policy).firstHalfSecPerKm).toBeCloseTo(50, 2);
  expect(recoveryAnalysis([], run, false).firstHalfSecPerKm).toBeNull();
  expect(JSON.stringify(run)).toBe(before);
});

test('Cycling gaps remain excluded consistently across whole record and paged analysis', async () => {
  const run = fixture(); run.points = [0, 5, 30, 35].map(second => ({ timestamp: start + second * 1000,
    latitude: 35 + second * 20 / 111195, longitude: 139, accuracy: 5, speed: 20 }));
  run.endedAt = new Date(start + 35000).toISOString();
  const source = sourceFromRun(run, policy), whole = runMetrics(run, policy);
  expect(whole.distanceMeters).toBeCloseTo(200, 0);
  expect((await pagedDistanceLaps(source, 1000, policy)).reduce((s, lap) => s + lap.distanceMeters, 0)).toBeCloseTo(whole.distanceMeters, 6);
});
