import type {MeasurementPurpose} from '@/domain/measurement-profile';
import {activityVoiceId} from './activity-announcer';
import { Platform } from 'react-native';
export function diagnosticLog(type: string, id: string, status: string, data: object, purpose:MeasurementPurpose='running') {
  try {
    if (Platform.OS !== 'android') return;
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const native = require('../../modules/run-announcer').default as typeof import('../../modules/run-announcer').default;
    const scoped=(value:string)=>purpose==='cycling'?value.startsWith('cycling:')||value.startsWith('preview-cues-cycling-')?value:activityVoiceId('cycling',value):'generic:'+value;
    const row=purpose==='running'?{type,id,status,data,loggedAt:Date.now()}:{type,id:scoped(id),status,data:{...data,activity:purpose,...(typeof(data as {runId?:unknown}).runId==='string'?{runId:scoped((data as {runId:string}).runId)}:{})},loggedAt:Date.now()};
    native.appendDiagnostic?.(JSON.stringify(row));
  } catch { /* Telemetry never participates in recording/save success. */ }
}
