/** Storage destinations are capabilities, never values supplied by a route. */
export type ActivityKind = 'running' | 'cycling';
export type MeasurementPurpose = ActivityKind | 'generic';
export type PaceValidationPolicy = Readonly<{ minSecPerKm: number; maxSecPerKm: number }>;
export const RUNNING_PACE_POLICY: PaceValidationPolicy = Object.freeze({minSecPerKm:120,maxSecPerKm:1800});
// ceil(1000 / 30 m/s): target stays within the existing Cycling GPS engineering limit.
export const CYCLING_PACE_POLICY: PaceValidationPolicy = Object.freeze({minSecPerKm:34,maxSecPerKm:1800});
export type DistancePolicy = Readonly<{ maxSpeedMetersPerSecond: number; maxGapMs?: number }>;
export type MeasurementProfile = Readonly<{
  purpose: MeasurementPurpose;
  version: 1;
  databaseName: 'runjourney.sqlite' | 'runjourney-cycling.sqlite' | null;
  distance: DistancePolicy;
  pace: PaceValidationPolicy;
  requestIntervalMs: number;
  persistenceIntervalMs: number;
  voice: Readonly<{ defaultSpeed: boolean; speedBasis: 'lap' | 'total' }>;
  gps: Readonly<{ distanceIntervalMeters: number; testRequestIntervalMs: number; testDistanceIntervalMeters: number;
    refreshExisting: 'always' | 'test'; availabilityOrder: 'background-first' | 'services-first'; notificationTitle: string }>;
  features: Readonly<{ history: boolean; pace: boolean; autoStop: boolean; sportVoice: boolean; cloudSync: boolean }>;
}>;

const profile = (value: MeasurementProfile): MeasurementProfile => Object.freeze({ ...value,
  distance: Object.freeze({ ...value.distance }), pace: Object.freeze({...value.pace}), gps: Object.freeze({ ...value.gps }), voice: Object.freeze({ ...value.voice }), features: Object.freeze({ ...value.features }) });

export const RUNNING_PROFILE = profile({ purpose: 'running', version: 1, databaseName: 'runjourney.sqlite', pace: RUNNING_PACE_POLICY,
  // No new gap filter: preserve the existing Running distance model exactly.
  distance: { maxSpeedMetersPerSecond: 12.5 }, requestIntervalMs: 5000, persistenceIntervalMs: 5000,
  voice: { defaultSpeed: false, speedBasis: 'lap' },
  gps: { distanceIntervalMeters: 5, testRequestIntervalMs: 1000, testDistanceIntervalMeters: 0,
    refreshExisting: 'test', availabilityOrder: 'services-first', notificationTitle: 'RunJourneyでランニングを記録中' },
  features: { history: true, pace: true, autoStop: true, sportVoice: true, cloudSync: true } });
export const CYCLING_PROFILE = profile({ purpose: 'cycling', version: 1, databaseName: 'runjourney-cycling.sqlite', pace: CYCLING_PACE_POLICY,
  // Engineering limits from Phase 0, not a claim of real-world accuracy.
  distance: { maxSpeedMetersPerSecond: 30, maxGapMs: 15000 }, requestIntervalMs: 1000, persistenceIntervalMs: 5000,
  voice: { defaultSpeed: true, speedBasis: 'total' },
  gps: { distanceIntervalMeters: 0, testRequestIntervalMs: 1000, testDistanceIntervalMeters: 0,
    refreshExisting: 'always', availabilityOrder: 'background-first', notificationTitle: 'RunJourneyでサイクリングを記録中' },
  features: { history: true, pace: true, autoStop: true, sportVoice: true, cloudSync: false } });
export const GENERIC_PROFILE = profile({ purpose: 'generic', version: 1, databaseName: null, pace: RUNNING_PACE_POLICY,
  distance: { maxSpeedMetersPerSecond: 30, maxGapMs: 15000 }, requestIntervalMs: 1000, persistenceIntervalMs: 5000,
  voice: { defaultSpeed: false, speedBasis: 'lap' },
  gps: { distanceIntervalMeters: 0, testRequestIntervalMs: 1000, testDistanceIntervalMeters: 0,
    refreshExisting: 'always', availabilityOrder: 'services-first', notificationTitle: 'RunJourneyで計測中' },
  features: { history: false, pace: false, autoStop: false, sportVoice: false, cloudSync: false } });

export function measurementProfile(purpose: MeasurementPurpose): MeasurementProfile {
  switch (purpose) {
    case 'running': return RUNNING_PROFILE;
    case 'cycling': return CYCLING_PROFILE;
    case 'generic': return GENERIC_PROFILE;
    default: throw new Error('未対応の計測用途です');
  }
}

export function activityDatabaseName(kind: ActivityKind) {
  const selected = measurementProfile(kind);
  if (!selected.features.history || !selected.databaseName) throw new Error('この用途は運動履歴を保存できません');
  return selected.databaseName;
}
