import type {ActivityKind} from '@/domain/measurement-profile';
import {createActivityAnnouncer} from './activity-announcer';
import {MeasurementOwnership} from './measurement-ownership';
type Native=typeof import('../../modules/run-announcer').default;
export function createDiagnosticAnnouncer(kind:ActivityKind,readNative:()=>Native,readOwner=()=>MeasurementOwnership.read()){
 const scope=()=>createActivityAnnouncer(kind,readNative(),readOwner);
 return ()=>{
  let lastPreview='';
  const scoped=scope(),base=scoped.forRun('preview-diagnostic-reader',0);
  return {...base,
   notifyBatch:async(text:string)=>{const packet=JSON.parse(text);if(typeof packet.runId!=='string'||!packet.runId.startsWith('preview-'))throw Error('診断音声は試聴専用です');lastPreview=packet.runId;await scoped.forRun(lastPreview,0).notifyBatch!(text);},
   stop:()=>{if(lastPreview)scoped.forRun(lastPreview,0).stop();},
   finishGoalCues:(id:string)=>id.startsWith('preview-')?scoped.forRun(id,0).finishGoalCues?.(id)??false:false,
  };
 };
}
