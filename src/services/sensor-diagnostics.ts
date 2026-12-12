import { Platform, PermissionsAndroid } from 'react-native';
import * as Application from 'expo-application';
import { DetectorJournal } from '@/services/detector-journal';

type ClockLocation = { timestamp: number; diagnosticElapsedNanos?: string; diagnosticSerializedNanos?: string };
function native() {
  if (Platform.OS !== 'android' || Application.applicationId !== 'app.runjourney.mobile.test') return null;
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  return require('../../modules/run-announcer').default as typeof import('../../modules/run-announcer').default;
}
/** Optional diagnostic observer. Never returns data to the RUN model or speech. */
type SensorNative=Pick<NonNullable<ReturnType<typeof native>>,'sensorControl'|'sensorStats'|'markerStats'|'sensorNotificationsAllowed'|'sensorGps'>;
export function createSensorDiagnostics(dependencies:{native:()=>SensorNative|null;journal:typeof DetectorJournal;available:()=>boolean}={
 native,journal:DetectorJournal,available:()=>Platform.OS==='android'&&Application.applicationId==='app.runjourney.mobile.test',
}){
const {native:readNative,journal,available}=dependencies;
const SensorDiagnostics = {
  available,
  control(action: string, value = '') { try { return available()&&readNative()?.sensorControl?.(action, value) || false; } catch { return false; } },
  begin(runId: string) { this.runId = runId; this.control('gpsStatus', journal.status); this.control('begin', runId); },
  async requestAlerts() {
    if (!this.available()) return false;
    try {
      if (Number(Platform.Version) >= 33) await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS, {
        title: 'Test診断の警告通知', message: '画面OFF中も診断の停止を確認するための通知です。既存の音声案内には追加しません。', buttonPositive: '続ける', buttonNegative: 'キャンセル',
      });
      this.lastAlertsCheck = 0;
      return readNative()?.sensorNotificationsAllowed?.() === true;
    } catch { return false; }
  },
  lastAlertsCheck: 0,
  alertsAllowed: false,
  status() {
    try {
      if(!available())return null;
      const bridge = readNative(); if (!bridge) return null;
      if (!bridge.sensorStats || !bridge.markerStats) throw Error('DIAGNOSTIC_API_UNAVAILABLE');
      if (Date.now() - this.lastAlertsCheck >= 5000) { this.lastAlertsCheck = Date.now(); this.alertsAllowed = bridge.sensorNotificationsAllowed?.() === true; }
      return { sensor: { ...JSON.parse(bridge.sensorStats?.() ?? '{}'), notificationsAllowed: this.alertsAllowed }, marker: JSON.parse(bridge.markerStats?.() ?? '{}') };
    } catch { return { sensor: { state: 'FAILED', warning: '診断状態を取得できません。採取成立を確認できません。' }, marker: { accepting: false } }; }
  },
  end(runId: string) { this.control('endRun', runId); },
  gps(locations: ClockLocation[], receivedAt: number) {
    try {
      if(!available())return;
      const bridge = readNative(); if (!bridge) return;
      if (this.lastGpsStatus !== journal.status) {
        this.lastGpsStatus = journal.status; bridge.sensorControl?.('gpsStatus', journal.status);
      }
      if (this.runId && !['ARMED', 'RECORDING'].includes(journal.status)) {
        bridge.sensorControl?.(journal.status === 'SEALED_PENDING_VERIFICATION' ? 'gpsEnded' : 'gpsFailed', this.runId); return;
      }
      locations.forEach((p, ordinal) => bridge.sensorGps?.(JSON.stringify({
        runId: this.runId, gpsCaptureId: journal.captureId ?? null, ordinal, epochMs: p.timestamp, jsReceivedWallMs: receivedAt,
        fixElapsedNs: p.diagnosticElapsedNanos ?? null, serializedElapsedNs: p.diagnosticSerializedNanos ?? null,
      })));
    } catch { /* An optional diagnostic must never reject normal GPS. */ }
  },
  runId: '',
  lastGpsStatus: '',
};
return SensorDiagnostics;
}
export const SensorDiagnostics=createSensorDiagnostics();
