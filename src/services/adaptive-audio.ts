import { diagnosticLog } from './diagnostic-log';
import { AppState, PermissionsAndroid, Platform } from 'react-native';
import SettingsStorage from '@/repositories/storage';
const KEY = '@runjourney/noise-volume/v1';
function native() {
  if (Platform.OS !== 'android') return null;
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  return require('../../modules/run-announcer').default as typeof import('../../modules/run-announcer').default;
}
export function createAdaptiveAudio(store: Pick<typeof SettingsStorage,'getItem'|'setItem'>, voiceId:(id:string)=>string=id=>id, scoped=false) {
const control=(action:'start'|'stop'|'finish'|'preview'|'enable'|'pause',id:string)=>{
 const bridge=native();
 if(scoped){if(!bridge?.activityNoiseControl)return 'UNSUPPORTED';return bridge.activityNoiseControl(action,id,'cycling');}
 return bridge?.noiseControl?.(action,id);
};
let ownsNoise=false;
let appObserver: { remove(): void } | undefined;
let observedRunId = '';
let observedConfigured = false;
const AdaptiveAudio = {
  async enabled() { return (await store.getItem(KEY)) === 'on'; },
  async setEnabled(value: boolean) {
    if (value) {
      if (Platform.OS !== 'android' || !(scoped?native()?.activityNoiseControl:native()?.noiseControl)) return false;
      const result = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.RECORD_AUDIO, {
        title: '騒音に合わせて案内音量を調整', message: '走行中に端末マイクで騒音レベルだけを測定します。音声は保存・送信しません。マイク利用表示と通知が出ます。',
        buttonPositive: '続ける', buttonNegative: 'キャンセル',
      });
      if (result !== PermissionsAndroid.RESULTS.GRANTED) return false;
    }
    await store.setItem(KEY, value ? 'on' : 'off');
    if (value) control('enable', '');
    if (!value) control('stop', '');
    if(!value)ownsNoise=false;
    return true;
  },
  async start(runId: string, workoutVoice = false) {
    try {
      const configured = await this.enabled();
      observedRunId = runId; observedConfigured = configured;
      diagnosticLog('NOISE_CONFIGURATION', runId + ':noise-config:' + Date.now(), 'RUN_START_OR_RESTORE', { runId, configured, appState: AppState.currentState, native: this.diagnostics() });
      if (AppState.currentState !== 'active' || !configured) return;
      if (!workoutVoice && await store.getItem('@runjourney/voice-announcement/v1') !== 'on') return;
      observedRunId = runId;
      if (!appObserver) appObserver = AppState.addEventListener('change', state => diagnosticLog('NOISE_APP_STATE', observedRunId + ':app:' + Date.now(), state, { runId: observedRunId, configured: true, native: this.diagnostics() }));
      const result = control('start', voiceId(runId));
      ownsNoise=result==='STARTING'||result==='RUNNING';
      diagnosticLog('NOISE_START', runId + ':noise:' + Date.now(), result ?? 'UNSUPPORTED', { runId, configured, native: this.diagnostics() });
      return result;
    } catch { /* Normal speech / GPS remain available. */ }
  },
  finish(runId = '') { appObserver?.remove(); appObserver = undefined; diagnosticLog('NOISE_RUN_SUMMARY', runId + ':noise-end', 'RUN_END', { runId, configured: observedRunId === runId ? observedConfigured : null, native: this.diagnostics() }); try { if(!scoped||ownsNoise)control('finish', voiceId(runId)); } catch { /* bounded microphone lease */ } ownsNoise=false; },
  stop() { appObserver?.remove(); appObserver = undefined; try { control('pause', ''); } catch { /* optional feature */ } ownsNoise=false; },
  async preview() {
    if (!await this.enabled()) return 'OFF';
    const result=control('preview', 'preview') ?? 'UNSUPPORTED';ownsNoise=result==='STARTING'||result==='RUNNING';return result;
  },
  diagnostics() { try { return native()?.noiseDiagnostics?.() ?? null; } catch { return null; } },
};

return AdaptiveAudio;
}
export const AdaptiveAudio=createAdaptiveAudio(SettingsStorage);
