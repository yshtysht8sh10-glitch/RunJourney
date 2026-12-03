import * as Location from 'expo-location';
import * as TaskManager from 'expo-task-manager';
import type { MeasurementProfile } from '@/domain/measurement-profile';

type Ports = { location: Pick<typeof Location, 'hasServicesEnabledAsync' | 'isBackgroundLocationAvailableAsync'
  | 'requestForegroundPermissionsAsync' | 'requestBackgroundPermissionsAsync' | 'getForegroundPermissionsAsync'
  | 'getBackgroundPermissionsAsync' | 'hasStartedLocationUpdatesAsync' | 'startLocationUpdatesAsync' | 'stopLocationUpdatesAsync'>;
  tasks: Pick<typeof TaskManager, 'isAvailableAsync'> };

export function activityGpsOptions(profile: MeasurementProfile, test: boolean, autoStop: boolean): Location.LocationTaskOptions {
  return { accuracy: Location.Accuracy.High,
    timeInterval: test ? profile.gps.testRequestIntervalMs : profile.requestIntervalMs,
    distanceInterval: test ? profile.gps.testDistanceIntervalMeters : autoStop ? 0 : profile.gps.distanceIntervalMeters,
    deferredUpdatesDistance: 0, deferredUpdatesInterval: 0, pausesUpdatesAutomatically: false,
    activityType: Location.ActivityType.Fitness, showsBackgroundLocationIndicator: true,
    foregroundService: { notificationTitle: profile.gps.notificationTitle, notificationBody: '画面をOFFにしても位置情報を記録します',
      notificationColor: '#E85D2A', killServiceOnDestroy: false } };
}

/** OS GPS only. No database, session ownership, voice, diagnostics or mode selection. */
export function createActivityGps(profile: MeasurementProfile, taskName: string,
  ports: Ports = { location: Location, tasks: TaskManager }) {
  const running = profile.purpose === 'running';
  const availableError = running ? 'このビルドではバックグラウンド計測を利用できません。開発ビルドを使用してください。' : 'バックグラウンドGPSを使用できません';
  const backgroundError = running ? 'この端末ではバックグラウンド位置情報を利用できません。' : availableError;
  const servicesError = running ? '端末の位置情報をONにしてください。' : '端末の位置情報をONにしてください';
  const requireServices = async () => { if (!(await ports.location.hasServicesEnabledAsync())) throw Error(servicesError); };
  const requireBackground = async () => { if (!(await ports.location.isBackgroundLocationAvailableAsync())) throw Error(backgroundError); };
  return {
    async assertAvailable() {
      if (!(await ports.tasks.isAvailableAsync())) throw Error(availableError);
      if (profile.gps.availabilityOrder === 'services-first') { await requireServices(); await requireBackground(); }
      else { await requireBackground(); await requireServices(); }
    },
    async requestPermissions() {
      if ((await ports.location.requestForegroundPermissionsAsync()).status !== Location.PermissionStatus.GRANTED)
        throw Error(running ? 'ランニング記録には位置情報の許可が必要です。' : '画面OFF中の記録には位置情報を「常に許可」にしてください');
      if ((await ports.location.requestBackgroundPermissionsAsync()).status !== Location.PermissionStatus.GRANTED)
        throw Error(running ? '画面OFF中も記録するには、位置情報を「常に許可」にしてください。' : '画面OFF中の記録には位置情報を「常に許可」にしてください');
    },
    async canRestore() {
      const foreground = await ports.location.getForegroundPermissionsAsync();
      const background = await ports.location.getBackgroundPermissionsAsync();
      return foreground.status === Location.PermissionStatus.GRANTED && background.status === Location.PermissionStatus.GRANTED;
    },
    async shouldRefresh(test: boolean) {
      return profile.gps.refreshExisting === 'always' || test || !(await ports.location.hasStartedLocationUpdatesAsync(taskName));
    },
    start: (test: boolean, autoStop = false) => ports.location.startLocationUpdatesAsync(taskName, activityGpsOptions(profile, test, autoStop)),
    async stop() {
      if (await ports.location.hasStartedLocationUpdatesAsync(taskName)) await ports.location.stopLocationUpdatesAsync(taskName);
    },
  };
}
