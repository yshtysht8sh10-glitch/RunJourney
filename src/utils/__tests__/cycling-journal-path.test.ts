/// <reference types="node" />
import {DatabaseSync} from 'node:sqlite';
import {Platform} from 'react-native';
import {CyclingRecorder} from '@/repositories/cycling-recorder';
import {CyclingDetectorJournal} from '@/services/cycling-detector-journal';
import {SqliteStore,type SqlConnection} from '@/repositories/sqlite-store';
import {CYCLING_PROFILE} from '@/domain/measurement-profile';
import {DEFAULT_CYCLING_SETTINGS} from '@/repositories/cycling-settings';
import {createDetectorJournalReplay,journalDecode} from '@/domain/detector-journal';
let mockRecords:string[]=[],mockStopped=false;
const mockKinds:string[]=[];
jest.mock('expo-application',()=>({applicationId:'app.runjourney.mobile.test'}));
jest.mock('../../../modules/run-announcer',()=>({__esModule:true,default:{
 activityJournalVersion:()=>1,
 activityJournalOpen:async(kind:string)=>{mockKinds.push(kind);return 'capture-c';},
 activityJournalOffer:(kind:string,id:string,payload:string)=>{if(kind!=='cycling'||id!=='capture-c')throw Error('destination');mockRecords.push(payload);return true;},
 activityJournalStop:(kind:string,id:string)=>{if(kind!=='cycling'||id!=='capture-c')throw Error('destination');mockStopped=true;},
 activityJournalStats:()=> '{}',activityJournalRead:async()=> '{}',
 detectorJournalOpen:()=>{throw Error('Running fallback');},detectorJournalOffer:()=>{throw Error('Running fallback');},
}}));
test('ARMED Cycling capture observes the actual shared recorder GPS and finish path with matching replay and SQLite',async()=>{
 jest.replaceProperty(Platform,'OS','android');mockRecords=[];mockStopped=false;mockKinds.length=0;
 const db=new DatabaseSync(':memory:');const sql:SqlConnection={execAsync:async q=>{db.exec(q);},runAsync:async(q,...args)=>db.prepare(q).run(...args),getAllAsync:async<T,>(q:string,...args:(string|number|null)[])=>db.prepare(q).all(...args) as T[]};
 const store=new SqliteStore(sql,CYCLING_PROFILE.distance,CYCLING_PROFILE.pace),recorder=new CyclingRecorder(async()=>store),start=1800000000000;
 try{
  await store.initialize();await CyclingDetectorJournal.arm('synthetic-path');expect(CyclingDetectorJournal.status).toBe('ARMED');
  await recorder.create('synthetic-cycling-path',new Date(start).toISOString(),DEFAULT_CYCLING_SETTINGS);
  for(let i=0;i<=20;i++)await recorder.ingest([{timestamp:start+i*1000,receivedAt:start+i*1000+10,latitude:i*15/111195,longitude:0,speed:15,accuracy:5}],'background');
  await recorder.prepareFinish(new Date(start+21000).toISOString());const saved=await recorder.finish();
  expect(saved!.distanceMeters).toBeGreaterThan(250);expect(await store.getDraft()).toBeNull();expect((await store.getRun(saved!.id))!.points).toEqual(saved!.points);
  expect(mockKinds).toEqual(['cycling']);expect(mockStopped).toBe(true);
  const replay=createDetectorJournalReplay(CYCLING_PROFILE.distance);mockRecords.forEach(text=>replay.push(journalDecode(text)));
  expect(replay.finish()).toMatchObject({complete:true,inputs:21,evaluations:21,mismatches:[]});
 }finally{CyclingDetectorJournal.stop();db.close();jest.restoreAllMocks();}
});
