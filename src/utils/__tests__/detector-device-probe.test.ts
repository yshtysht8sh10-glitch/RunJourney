import {CYCLING_PROFILE,RUNNING_PROFILE} from '@/domain/measurement-profile';
import { runDetectorDeviceProbe,createDetectorDeviceRunner } from '@/services/detector-device-probe';
import { journalDecode,createDetectorJournalReplay } from '@/domain/detector-journal';
import { DetectorJournal,DetectorJournalRecorder } from '@/services/detector-journal';
import { AppState, Platform } from 'react-native';
let mockOffset=0;
let mockRecords:string[]=[],mockSealed=false;let mockPulse:(()=>void)|undefined;let mockClockStarted=false;
jest.mock('../../../modules/legacy-storage-reader',()=>({__esModule:true,default:{activityMetadata:async()=>({rows:[],exists:true})}}));
jest.mock('expo-location',()=>({hasStartedLocationUpdatesAsync:async()=>false}));
jest.mock('expo-application',()=>({applicationId:'app.runjourney.mobile.test'}));
jest.mock('@/repositories/run-repository',()=>({RunRepository:{getActiveRun:jest.fn(async()=>null)}}));
jest.mock('@/services/diagnostic-log',()=>({diagnosticLog:jest.fn()}));
jest.mock('../../../modules/run-announcer',()=>({__esModule:true,default:{
 measurementOwnership:async()=>JSON.stringify({version:1,generation:0,binding:null,leases:{}}),
 activityDiagnosticClock:(action:string)=>{if(action==='start'){mockClockStarted=true;return 'probe-ticket';}return '';},
 diagnostics:()=>({running:false}),addListener:(event:string,listener:()=>void)=>{mockPulse=listener;return {remove:()=>undefined};},detectorJournalDeviceClock:()=>{mockClockStarted=true;},detectorJournalDeviceScreen:()=>false,finishClock:()=>undefined,detectorJournalOpen:async()=>{mockRecords=[];mockSealed=false;return 'synthetic-session';},
 detectorJournalOffer:(s:string)=>{mockRecords.push(s);return true;},detectorJournalStop:()=>{mockSealed=true;},
 detectorJournalList:async()=>JSON.stringify([{id:'synthetic-session',bytes:mockRecords.reduce((n,r)=>n+r.length,0),sealState:mockSealed&&JSON.parse(mockRecords.at(-1)??'{}').kind==='END'?'SEALED':'INCOMPLETE'}]),
 detectorJournalRead:async(id:string,offset:number)=>JSON.stringify({records:mockRecords.slice(offset,offset+128),done:offset+128>=mockRecords.length,storageComplete:mockSealed&&JSON.parse(mockRecords.at(-1)??'{}').kind==='END'}),
 detectorJournalOpenReader:async()=>{mockOffset=0;return 'cursor';},
 detectorJournalNextPage:async()=>{
  const records=mockRecords.slice(mockOffset,mockOffset+128);mockOffset+=records.length;
  return JSON.stringify({records,done:mockOffset>=mockRecords.length,authenticatedRecords:mockOffset,storageComplete:mockSealed&&JSON.parse(mockRecords.at(-1)??'{}').kind==='END'});
 },
 detectorJournalCloseReader:async()=>undefined,
 detectorJournalStats:()=>JSON.stringify({keyClass:'test-key-not-real-keystore'}),
}}));
beforeEach(()=>{jest.replaceProperty(Platform,'OS','android');DetectorJournal.stop();});
afterEach(()=>jest.restoreAllMocks());
test('synthetic device harness seals/replays shared observer without creating user RUNs',async()=>{
 const r=await runDetectorDeviceProbe('short','unit-test');expect(r.matchedBaseline).toBe(true);expect(r.processed).toBe(240);
 expect(r.replay).toMatchObject({complete:true,inputs:240,batches:240,mismatches:[]});expect(r.sealState).toBe('SEALED');
 expect(r.legacyReplay).toMatchObject({complete:true,inputs:240,mismatches:[]});
 expect(journalDecode(mockRecords[0]).data.coverage).toBe('JS_SUBMITTED_ONLY');
});
test('injected transport refusal keeps all synthetic GPS/detector steps matching baseline',async()=>{
 const r=await runDetectorDeviceProbe('failure','unit-test');expect(r.matchedBaseline).toBe(true);expect(r.processed).toBe(240);
 expect(r.recorderStatus).toBe('INCOMPLETE');expect(r.replay).toMatchObject({complete:false});expect(r.sealState).toBe('INCOMPLETE');
});

test('paced probe drives ON/OFF from native pulses only with identical AppState inputs',async()=>{
 const prior=AppState.currentState;Object.defineProperty(AppState,'currentState',{value:'background',configurable:true,writable:true});mockClockStarted=false;
 try{
 const p=runDetectorDeviceProbe('paced','unit-test');
 for(let n=0;n<500&&!mockClockStarted;n++)await Promise.resolve();expect(mockClockStarted).toBe(true);
 for(let i=0;i<50;i++){mockPulse!();for(let n=0;n<50;n++)await Promise.resolve();}
 const r=await p;expect(r.matchedBaseline).toBe(true);expect(r.screenOffOn).toBe(25);expect(r.screenOffOff).toBe(25);expect(r.offPulses).toBe(25);
 expect(r.replay).toMatchObject({complete:true,inputs:25,mismatches:[]});
 }finally{Object.defineProperty(AppState,'currentState',{value:prior,configurable:true,writable:true});}
});

test('normal timed capture completion is not a transport failure',async()=>{
 const r=await runDetectorDeviceProbe('limit','unit-test');
 expect(r.matchedBaseline).toBe(true);
 expect(r.firstFailureAtStep).toBeUndefined();
 expect(r.sealState).toBe('SEALED');
 expect(r.replay).toMatchObject({complete:true,inputs:1,mismatches:[]});
 expect(r.processed).toBe(240);
});

test('one synthetic runner records and replays Cycling high-speed input with the fixed activity policy',async()=>{
 const records:string[]=[];
 const recorder=new DetectorJournalRecorder({open:async()=>'synthetic-cycling',offer:text=>{records.push(text);return true;},stop:()=>{}},()=>true);
 await recorder.arm('unit');const on=createDetectorDeviceRunner(recorder,CYCLING_PROFILE.distance,()=>15);
 for(let i=0;i<60;i++)on.step();on.finish();
 const own=createDetectorJournalReplay(CYCLING_PROFILE.distance),wrong=createDetectorJournalReplay(RUNNING_PROFILE.distance);
 for(const text of records){const row=journalDecode(text);own.push(row);wrong.push(row);}
 expect(own.finish()).toMatchObject({complete:true,inputs:60,evaluations:60,mismatches:[]});
 expect(wrong.finish().mismatches.length).toBeGreaterThan(0);
});
