import type { LocationObject } from 'expo-location';
import type { ActivityKind } from '@/domain/measurement-profile';
import type { LocationPoint } from '@/types/run';
import type { RawLocationObservation } from '@/utils/gps-observation';
import { MeasurementSessions } from './measurement-sessions';

export function locationPoint({ coords, timestamp }: LocationObject): LocationPoint {
  return { latitude: coords.latitude, longitude: coords.longitude, timestamp, accuracy: coords.accuracy ?? undefined,
    altitude: coords.altitude ?? undefined, speed: coords.speed ?? undefined };
}
export function locationObservation(location: LocationObject, receivedAt: number): RawLocationObservation {
  return { ...locationPoint(location), accuracy: location.coords.accuracy, speed: location.coords.speed, receivedAt };
}

/** One delivery gate for both task registrations. Lifecycle/voice follow-up must
 * run after this promise resolves, never inside its Native GPS write lease. */
export function deliverActivityLocations<T>(kind: ActivityKind, locations: LocationObject[], receivedAt: number,
  guarded: boolean, active: () => Promise<{ id: string; startedAt: string } | null>,
  ingest: (copied: LocationObject[]) => Promise<T | null>, commit?: () => Promise<void>): Promise<T | null> {
  const copied = locations.map(location => ({ ...location, coords: { ...location.coords } }));
  if (!guarded) return ingest(copied);
  return MeasurementSessions.withBufferedInput(kind, receivedAt, JSON.stringify(copied).length * 2, async owner => {
    const record = await active();
    if (!record || record.id !== owner.sessionId || Date.parse(record.startedAt) !== owner.startedAt)
      throw Error(`${kind === 'running' ? 'ランニング' : 'サイクリング'}の保存先所有権が一致しません`);
    return ingest(copied);
  }, commit, copied.length);
}
