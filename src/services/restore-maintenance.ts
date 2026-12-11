import type {ActivityKind} from '@/domain/measurement-profile';
import type {SqliteStore} from '@/repositories/sqlite-store';

type Bridge={measurementMaintenance?:(action:string,payload:string)=>Promise<string>};
export type RestoreGuard=<T>(store:SqliteStore,operation:()=>Promise<T>)=>Promise<T>;
/** A lost SQL/Native ACK retains the gate until process restart; never guess that
 * a rejected Promise means rollback. No timeout, fallback or unconditional finally. */
export function createRestoreMaintenance(native:()=>Bridge,inspectIdle:()=>Promise<void>,purpose:ActivityKind='cycling'):RestoreGuard{
 return async(store,operation)=>{
  const bridge=native();if(!bridge.measurementMaintenance)throw Error('このAPKは安全な復元排他に未対応です。更新まで復元できません');
  let token:string;
  try{const ack=JSON.parse(await bridge.measurementMaintenance('begin',JSON.stringify({purpose})));if(typeof ack.token!=='string'||!ack.token)throw Error('ACK');token=ack.token;}
  catch(error){if(/OWNERSHIP_(BUSY|MAINTENANCE_BUSY)/.test(String(error)))throw Error('計測中または復元処理中のため復元できません。計測を終了してから再試行してください');throw Error('復元準備の確定を確認できません。データを消去せずアプリを再起動し、未終了記録を確認してください');}
  try{
   await inspectIdle();
   if(await store.getDraft())throw Error('未終了の記録があります');
   const result=await operation();
   const restored=await store.getDraft();
   const draft=restored?{id:restored.id,startedAt:Date.parse(restored.startedAt),ended:!!restored.endedAt}:null;
   if(draft&&!Number.isFinite(draft.startedAt))throw Error('復元記録の時刻を確認できません');
   const ack=JSON.parse(await bridge.measurementMaintenance('complete',JSON.stringify({token,draft})));
   if(ack.completed!==true)throw Error('復元完了ACKを確認できません');
   return result;
  }catch{throw Error('復元の確定を確認できないため、新規計測を保護停止しています。データを消去せずアプリを再起動し、未終了記録を確認してください');}
 };
}
function restoreMaintenanceFor(purpose:ActivityKind){return createRestoreMaintenance(()=>{
 // eslint-disable-next-line @typescript-eslint/no-require-imports
 return require('../../modules/run-announcer').default as Bridge;
},async()=>{
 // Read headers only while the Native lock excludes every START.
 // eslint-disable-next-line @typescript-eslint/no-require-imports
 const reader=require('../../modules/legacy-storage-reader').default as typeof import('../../modules/legacy-storage-reader').default;
 const headers=await Promise.all([reader.activityMetadata('running','draft',1),reader.activityMetadata('cycling','draft',1)]);
 if(headers.some(result=>result.rows.length))throw Error('未終了の記録があります');
 // eslint-disable-next-line @typescript-eslint/no-require-imports
 const location=require('expo-location') as typeof import('expo-location');
 if((await Promise.all(['runjourney-background-location','runjourney-cycling-location'].map(task=>location.hasStartedLocationUpdatesAsync(task)))).some(Boolean))throw Error('GPS計測が続いています');
},purpose);}
export const cyclingRestoreMaintenance=restoreMaintenanceFor('cycling');
export const runningRestoreMaintenance=restoreMaintenanceFor('running');
