import {MeasurementOwnership} from './measurement-ownership';
/** Read-only precondition. Never adopts/clears drafts or stops orphan tracking. */
export async function diagnosticMeasurementActive(){
 if((await MeasurementOwnership.read()).binding)return true;
 // eslint-disable-next-line @typescript-eslint/no-require-imports
 const reader=require('../../modules/legacy-storage-reader').default as typeof import('../../modules/legacy-storage-reader').default;
 const headers=await Promise.all([reader.activityMetadata('running','draft',1),reader.activityMetadata('cycling','draft',1)]);
 if(headers.some(row=>row.rows.length))return true;
 // eslint-disable-next-line @typescript-eslint/no-require-imports
 const location=require('expo-location') as typeof import('expo-location');
 return (await Promise.all(['runjourney-background-location','runjourney-cycling-location'].map(task=>location.hasStartedLocationUpdatesAsync(task)))).some(Boolean);
}
