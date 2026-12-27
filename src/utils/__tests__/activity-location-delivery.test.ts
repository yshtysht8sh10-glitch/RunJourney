import type { LocationObject } from 'expo-location';
import { deliverActivityLocations, locationPoint, locationObservation } from '@/services/activity-location-delivery';
import { MeasurementSessions } from '@/services/measurement-sessions';
jest.mock('@/services/measurement-sessions', () => ({ MeasurementSessions: { withBufferedInput: jest.fn() } }));
const raw = (): LocationObject => ({ timestamp: 1000, coords: { latitude: 35, longitude: 139,
  accuracy: null, altitude: null, altitudeAccuracy: null, heading: null, speed: null } });
const owner = { sessionId: 'fixed', startedAt: 1000 };
beforeEach(() => { jest.clearAllMocks();
  jest.mocked(MeasurementSessions.withBufferedInput).mockImplementation(async (_kind, _at, _bytes, work) => work(owner as never));
});
test('point and observation adapters retain the legacy undefined/null distinction and receipt time', () => {
  expect(locationPoint(raw())).toEqual({ latitude: 35, longitude: 139, timestamp: 1000, accuracy: undefined, speed: undefined, altitude: undefined });
  expect(locationObservation(raw(), 2000)).toEqual({ latitude: 35, longitude: 139, timestamp: 1000, accuracy: null, speed: null, altitude: undefined, receivedAt: 2000 });
});
test.each(['running', 'cycling'] as const)('%s delivery verifies fixed identity and snapshots caller-owned coordinates', async kind => {
  const point = raw(), active = jest.fn(async () => ({ id: 'fixed', startedAt: new Date(1000).toISOString() }));
  let release!: () => void; const held = new Promise<void>(resolve => { release = resolve; });
  jest.mocked(MeasurementSessions.withBufferedInput).mockImplementation(async (_kind, _at, _bytes, work) => { await held; return work(owner as never); });
  const ingest = jest.fn(async (copied: LocationObject[]) => copied[0].coords.latitude);
  const result = deliverActivityLocations(kind, [point], 2000, true, active, ingest);
  point.coords.latitude = 80; release();
  expect(await result).toBe(35); expect(active).toHaveBeenCalledTimes(1);
  expect(MeasurementSessions.withBufferedInput).toHaveBeenCalledWith(kind, 2000, expect.any(Number), expect.any(Function), undefined, 1);
});
test.each([{ id: 'other', startedAt: new Date(1000).toISOString() }, { id: 'fixed', startedAt: new Date(1001).toISOString() }])('wrong ID/start cannot invoke the recorder', async header => {
  const ingest = jest.fn();
  await expect(deliverActivityLocations('cycling', [raw()], 2000, true, async () => header, ingest)).rejects.toThrow('所有権');
  expect(ingest).not.toHaveBeenCalled();
});
test('legacy Running delivery never calls Native ownership or a separate active lookup', async () => {
  const active = jest.fn(), ingest = jest.fn(async () => 1);
  expect(await deliverActivityLocations('running', [raw()], 2000, false, active, ingest)).toBe(1);
  expect(active).not.toHaveBeenCalled(); expect(MeasurementSessions.withBufferedInput).not.toHaveBeenCalled();
});
