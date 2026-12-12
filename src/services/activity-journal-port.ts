import type {ActivityKind} from '@/domain/measurement-profile';
type Bridge=typeof import('../../modules/run-announcer').default;
/** Fixed-purpose adapter for the existing recorder/reader. No legacy fallback. */
export function createActivityJournalPort(purpose:ActivityKind,readNative:()=>Bridge){
 if(purpose!=='running'&&purpose!=='cycling')throw Error('未対応の診断用途です');
 let captureId='';
 const bridge=()=>{const value=readNative();if(value.activityJournalVersion?.()!==1||![value.activityJournalOpen,value.activityJournalOffer,value.activityJournalStop,value.activityJournalStats,value.activityJournalRead].every(fn=>typeof fn==='function'))throw Error('このAPKは競技別GPS診断に未対応です');return value;};
 const read=(action:string,value='',offset=0)=>{const api=bridge();if(!api.activityJournalRead)throw Error('診断読取APIがありません');return api.activityJournalRead(action,purpose,value,offset);};
 return {
  available(){try{return bridge().activityJournalVersion?.()===1;}catch{return false;}},
  native:{
   async detectorJournalOpen(){const api=bridge();if(!api.activityJournalOpen)throw Error('診断開始APIがありません');captureId=await api.activityJournalOpen(purpose);return captureId;},
   detectorJournalOffer(payload:string){const api=bridge();return !!captureId&&api.activityJournalOffer?.(purpose,captureId,payload)===true;},
   detectorJournalStop(){if(captureId)bridge().activityJournalStop?.(purpose,captureId);},
   detectorJournalStats(){const api=bridge();if(!api.activityJournalStats)throw Error('診断状態APIがありません');return api.activityJournalStats(purpose);},
   detectorJournalList:()=>read('list'),detectorJournalRead:(id:string,offset:number)=>read('read',id,offset),
   detectorJournalOpenReader:(id:string)=>read('openReader',id),detectorJournalNextPage:(token:string)=>read('nextPage',token),
   async detectorJournalCloseReader(token:string){await read('closeReader',token);},
  },
 };
}
