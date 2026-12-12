import type {ActivityKind} from '@/domain/measurement-profile';
type Native=typeof import('../../modules/run-announcer').default;
/** Native pulses only. Cleanup has a preview ticket, never the real RUN clock. */
export function createDiagnosticClock(purpose:ActivityKind,readNative:()=>Native){
 let ticket='',subscription:{remove():void}|undefined,checking=false;
 return {
  start(check:()=>Promise<unknown>,leaseMs=90000){
   if(ticket)throw Error('診断時計は実行中です');
   const native=readNative();if(!native.activityDiagnosticClock||!native.addListener)throw Error('更新済みTest APKが必要です');
   subscription=native.addListener('finishClock',()=>{if(!ticket||checking)return;checking=true;void check().catch(()=>undefined).finally(()=>{checking=false;});});
   try{ticket=native.activityDiagnosticClock('start',purpose,String(leaseMs));if(!ticket)throw Error('診断時計の開始ACKがありません');}
   catch(error){subscription.remove();subscription=undefined;throw error;}
  },
  stop(){const token=ticket;ticket='';subscription?.remove();subscription=undefined;if(token)readNative().activityDiagnosticClock?.('stop',purpose,token);},
 };
}
