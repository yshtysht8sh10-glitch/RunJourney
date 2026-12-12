import type {ActivityKind} from '@/domain/measurement-profile';
type Bridge=typeof import('../../modules/run-announcer').default;
/** The shared sensor observer sees only this immutable activity's Native port. */
export function createActivitySensorPort(purpose:ActivityKind,readNative:()=>Bridge){
 if(purpose!=='running'&&purpose!=='cycling')throw Error('未対応の診断用途です');
 const bridge=()=>{const api=readNative();if(api.activitySensorVersion?.()!==1||![api.activitySensorControl,api.activitySensorStats,api.activitySensorGps,api.activitySensorRead,api.activityDiagnosticAuditRead,api.activitySensorNotificationsAllowed].every(fn=>typeof fn==='function'))throw Error('このAPKは競技別センサー診断に未対応です');return api;};
 return {
  available(){try{bridge();return true;}catch{return false;}},
  native:{
   sensorControl:(action:string,value:string)=>bridge().activitySensorControl!(purpose,action,value),
   sensorStats:()=>bridge().activitySensorStats!(purpose),
   sensorGps:(payload:string)=>bridge().activitySensorGps!(purpose,payload),
   sensorRead:()=>bridge().activitySensorRead!(purpose),diagnosticAuditRead:()=>bridge().activityDiagnosticAuditRead!(purpose),
   sensorNotificationsAllowed:()=>bridge().activitySensorNotificationsAllowed!(purpose),
   markerStats:()=>bridge().activityMarkerStats?.(purpose)??JSON.stringify({state:'UNAVAILABLE',accepting:false,acceptanceReason:'MARKER_API_UNAVAILABLE'}),
  },
 };
}
