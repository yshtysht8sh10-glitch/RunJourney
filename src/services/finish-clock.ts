import { Platform } from 'react-native';

let activeClock: object | undefined;
/** Android foreground-service pulse also runs when JS timers are background-throttled.
 * The persisted active clock is authoritative; a delayed pulse never shifts the end.
 */
export function createFinishClock(scoped=false) {
let timer: ReturnType<typeof setInterval> | undefined;
let subscription: { remove(): void } | undefined;
let checking = false;
const identity={};
const FinishClock = {
  start(check: () => Promise<unknown>, previewMs = 0) {
    if(activeClock&&activeClock!==identity)throw Error('別用途の終了時計が動作中です');
    this.stop();
    activeClock=identity;
    const pulse = () => {
      if(activeClock!==identity)return;
      if (checking) return;
      checking = true;
      void check().catch(() => undefined).finally(() => { checking = false; });
    };
    // Probe deliberately disables the JS fallback to prove native wake-up delivery.
    if(!previewMs) timer = setInterval(pulse, 1000);
    if (Platform.OS === 'android') {
      try {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const native = require('../../modules/run-announcer').default as typeof import('../../modules/run-announcer').default;
        subscription = native.addListener?.('finishClock', pulse);
        if(previewMs){
          if(!native.previewFinishClock)throw Error('画面OFF試聴には更新済みTest APKが必要です');
          native.previewFinishClock(previewMs);
        }else if(native.activityFinishClock)native.activityFinishClock(true,scoped?'cycling':'running');
        else native.finishClock?.(true);
      } catch (error) { if(previewMs){this.stop();throw error;} console.warn('Native finish clock unavailable', error); }
    }
  },
  stop() {
    if (timer) clearInterval(timer);
    timer = undefined; subscription?.remove(); subscription = undefined;
    if(activeClock&&activeClock!==identity||scoped&&activeClock!==identity)return;
    if(activeClock===identity)activeClock=undefined;
    if (Platform.OS === 'android') {
      try {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const native=require('../../modules/run-announcer').default as typeof import('../../modules/run-announcer').default;
        if(native.activityFinishClock)native.activityFinishClock(false,scoped?'cycling':'running');
        else native.finishClock?.(false);
      } catch { /* Old binaries can still use the shared clock. */ }
    }
  },
};
return FinishClock;
}
export const FinishClock = createFinishClock();
