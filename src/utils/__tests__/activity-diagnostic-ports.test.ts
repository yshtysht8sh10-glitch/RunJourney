import {createSensorDiagnostics} from '@/services/sensor-diagnostics';
import {DetectorJournalRecorder} from '@/services/detector-journal';
import {replayDetectorJournal,journalDecode,type JournalRecord} from '@/domain/detector-journal';
import {CYCLING_PROFILE} from '@/domain/measurement-profile';
import {GpsObservationSession,type ObservationAdmission} from '@/utils/gps-observation';
import {detectStop} from '@/utils/run-model';
import type {ActiveRun} from '@/types/run';

test('sensor instances keep RUN/capture/status state in their own fixed bridge',()=>{
 const make=(captureId:string)=>{
  const control=jest.fn((action:string)=>!!action),gps=jest.fn();
  const bridge={sensorControl:control,sensorGps:gps};
  const journal=new DetectorJournalRecorder({open:async()=>'',offer:()=>true,stop:()=>{}},()=>false);journal.captureId=captureId;journal.status='RECORDING';
  const port=createSensorDiagnostics({native:()=>bridge as unknown as typeof import('../../../modules/run-announcer').default,journal,available:()=>true});
  return {port,control,gps};
 };
 const a=make('capture-a'),b=make('capture-b');a.port.begin('same-id');b.port.begin('same-id');
 a.port.gps([{timestamp:100}],150);expect(JSON.parse(a.gps.mock.calls[0][0])).toMatchObject({runId:'same-id',gpsCaptureId:'capture-a'});expect(b.gps).not.toHaveBeenCalled();
 a.port.end('same-id');expect(b.control.mock.calls.filter(([action])=>action==='endRun')).toHaveLength(0);
});

test('unavailable sensor port cannot read or command another Native bridge',()=>{
 const native=jest.fn(),journal=new DetectorJournalRecorder({open:async()=>'',offer:()=>true,stop:()=>{}},()=>false);
 const port=createSensorDiagnostics({native,journal,available:()=>false});
 port.begin('denied');expect(port.control('arm')).toBe(false);expect(port.status()).toBeNull();port.gps([{timestamp:100}],150);port.end('denied');expect(native).not.toHaveBeenCalled();
});

test('one replay implementation receives the fixed activity speed policy',async()=>{
 const records:JournalRecord[]=[];
 const journal=new DetectorJournalRecorder({open:async()=> 'synthetic',offer:text=>{records.push(journalDecode(text));return true;},stop:()=>{}},()=>true);
 const start=1800200000000;let run:ActiveRun={id:'synthetic-policy',startedAt:new Date(start).toISOString(),createdAt:'',updatedAt:'',distanceMeters:0,points:[],features:{autoStop:true,break:true},diagnostics:{entries:[],counts:{},processed:0}};
 await journal.arm();journal.begin(run);const observation=new GpsObservationSession(undefined,undefined);
 const raws=[0,1,2,3].map(second=>({timestamp:start+second*1000,receivedAt:start+4000,latitude:35+second*20/111195,longitude:139,accuracy:5,speed:20}));
 journal.input(run,raws,'active');const counts={...run.diagnostics!.counts},admissions:ObservationAdmission[]=[];
 const accepted=observation.ingest(raws,counts,'active',start,entry=>admissions.push(entry));run={...run,diagnostics:{...run.diagnostics!,counts}};journal.admission(admissions);
 for(const input of accepted){run=detectStop(run,input.point,'live-observation',input.window,CYCLING_PROFILE.distance.maxSpeedMetersPerSecond);journal.output(input,run);}
 journal.batchEnd(run);journal.end(run);
 expect(replayDetectorJournal(records,CYCLING_PROFILE.distance)).toMatchObject({complete:true,mismatches:[]});
 expect(replayDetectorJournal(records).complete).toBe(false);
});
