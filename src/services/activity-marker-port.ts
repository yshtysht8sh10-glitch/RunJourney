import type {ActivityKind} from '@/domain/measurement-profile';
type Bridge=typeof import('../../modules/run-announcer').default;
export function createActivityMarkerPort(purpose:ActivityKind,readNative:()=>Bridge){
 if(purpose!=='running'&&purpose!=='cycling')throw Error('未対応のマーカー用途です');
 const bridge=()=>{const api=readNative();if(api.activityMarkerVersion?.()!==1||![api.activityMarkerControl,api.activityMarkerStats,api.activityMarkerRead].every(fn=>typeof fn==='function'))throw Error('このAPKは競技別マーカーに未対応です');return api;};
 return {available(){try{bridge();return true;}catch{return false;}},native:{
  markerControl:(action:Parameters<NonNullable<Bridge['markerControl']>>[0])=>bridge().activityMarkerControl!(purpose,action),
  markerStats:()=>bridge().activityMarkerStats!(purpose),markerRead:()=>bridge().activityMarkerRead!(purpose),
 }};
}
