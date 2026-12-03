import { createActivityGps, activityGpsOptions } from '@/services/activity-gps';
import { CYCLING_PROFILE, RUNNING_PROFILE } from '@/domain/measurement-profile';
jest.mock('expo-location', () => ({ Accuracy: { High: 4 }, ActivityType: { Fitness: 3 }, PermissionStatus: { GRANTED: 'granted' } }));
jest.mock('expo-task-manager', () => ({}));
const granted = { status: 'granted', granted: true, canAskAgain: true, expires: 'never' } as const;
function fixture(profile = RUNNING_PROFILE) {
  const order: string[] = [];
  const location = {
    hasServicesEnabledAsync: jest.fn(async () => { order.push('services'); return true; }),
    isBackgroundLocationAvailableAsync: jest.fn(async () => { order.push('background'); return true; }),
    requestForegroundPermissionsAsync: jest.fn(async () => granted), requestBackgroundPermissionsAsync: jest.fn(async () => granted),
    getForegroundPermissionsAsync: jest.fn(async () => granted), getBackgroundPermissionsAsync: jest.fn(async () => granted),
    hasStartedLocationUpdatesAsync: jest.fn(async () => true), startLocationUpdatesAsync: jest.fn(async () => undefined),
    stopLocationUpdatesAsync: jest.fn(async () => undefined),
  };
  const tasks = { isAvailableAsync: jest.fn(async () => { order.push('task'); return true; }) };
  const controller = createActivityGps(profile, 'fixed-task', { location, tasks } as unknown as NonNullable<Parameters<typeof createActivityGps>[2]>);
  return { controller, location, tasks, order };
}
const common = { accuracy: 4, deferredUpdatesDistance: 0, deferredUpdatesInterval: 0, pausesUpdatesAutomatically: false,
  activityType: 3, showsBackgroundLocationIndicator: true };
const foreground = (notificationTitle: string) => ({ notificationTitle, notificationBody: '画面をOFFにしても位置情報を記録します',
  notificationColor: '#E85D2A', killServiceOnDestroy: false });
test('Running normal/Test/Auto Stop options equal the pre-refactor registration contract', () => {
  expect(activityGpsOptions(RUNNING_PROFILE, false, false)).toEqual({ ...common, timeInterval: 5000, distanceInterval: 5,
    foregroundService: foreground('RunJourneyでランニングを記録中') });
  expect(activityGpsOptions(RUNNING_PROFILE, false, true)).toEqual({ ...common, timeInterval: 5000, distanceInterval: 0,
    foregroundService: foreground('RunJourneyでランニングを記録中') });
  expect(activityGpsOptions(RUNNING_PROFILE, true, false)).toEqual({ ...common, timeInterval: 1000, distanceInterval: 0,
    foregroundService: foreground('RunJourneyでランニングを記録中') });
});
test('Cycling retains 1s/0m, its own title and immutable independent profile', () => {
  expect(activityGpsOptions(CYCLING_PROFILE, false, false)).toEqual({ ...common, timeInterval: 1000, distanceInterval: 0,
    foregroundService: foreground('RunJourneyでサイクリングを記録中') });
  expect(Object.isFrozen(CYCLING_PROFILE.gps)).toBe(true);
  expect(CYCLING_PROFILE.gps).not.toBe(RUNNING_PROFILE.gps);
});
test('availability check order and errors preserve both previous paths', async () => {
  const run = fixture(), cycle = fixture(CYCLING_PROFILE);
  await run.controller.assertAvailable(); await cycle.controller.assertAvailable();
  expect(run.order).toEqual(['task', 'services', 'background']); expect(cycle.order).toEqual(['task', 'background', 'services']);
  run.tasks.isAvailableAsync.mockResolvedValue(false);
  await expect(run.controller.assertAvailable()).rejects.toThrow('開発ビルドを使用してください');
});
test('Running refreshes only Test/existing-absent; Cycling always refreshes without OS lookup', async () => {
  const run = fixture(), cycle = fixture(CYCLING_PROFILE);
  expect(await run.controller.shouldRefresh(false)).toBe(false);
  run.location.hasStartedLocationUpdatesAsync.mockResolvedValue(false);
  expect(await run.controller.shouldRefresh(false)).toBe(true);
  run.location.hasStartedLocationUpdatesAsync.mockClear();
  expect(await run.controller.shouldRefresh(true)).toBe(true); expect(run.location.hasStartedLocationUpdatesAsync).not.toHaveBeenCalled();
  expect(await cycle.controller.shouldRefresh(false)).toBe(true); expect(cycle.location.hasStartedLocationUpdatesAsync).not.toHaveBeenCalled();
});
test('permissions are requested in order and foreground denial never requests background', async () => {
  const f = fixture(); await f.controller.requestPermissions();
  expect(f.location.requestForegroundPermissionsAsync.mock.invocationCallOrder[0]).toBeLessThan(f.location.requestBackgroundPermissionsAsync.mock.invocationCallOrder[0]);
  f.location.requestForegroundPermissionsAsync.mockRejectedValue(Error('denied')); f.location.requestBackgroundPermissionsAsync.mockClear();
  await expect(f.controller.requestPermissions()).rejects.toThrow('denied'); expect(f.location.requestBackgroundPermissionsAsync).not.toHaveBeenCalled();
});
test('restore reads permission status without requesting; start/stop use only the fixed task', async () => {
  const f = fixture(); expect(await f.controller.canRestore()).toBe(true);
  expect(f.location.requestForegroundPermissionsAsync).not.toHaveBeenCalled();
  await f.controller.start(false, false);
  expect(f.location.startLocationUpdatesAsync).toHaveBeenCalledWith('fixed-task', activityGpsOptions(RUNNING_PROFILE, false, false));
  await f.controller.stop(); expect(f.location.stopLocationUpdatesAsync).toHaveBeenCalledWith('fixed-task');
  f.location.hasStartedLocationUpdatesAsync.mockResolvedValue(false); f.location.stopLocationUpdatesAsync.mockClear();
  await f.controller.stop(); expect(f.location.stopLocationUpdatesAsync).not.toHaveBeenCalled();
});
