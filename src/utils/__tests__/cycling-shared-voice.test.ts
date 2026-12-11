/// <reference types="node" />
import { DatabaseSync } from 'node:sqlite';
import { SqliteStore, type SqlConnection } from '@/repositories/sqlite-store';
import { CYCLING_PROFILE } from '@/domain/measurement-profile';
import { CyclingRepository } from '@/repositories/cycling-repository';
import { CyclingVoice,CyclingVoicePreferences,CyclingGoalCues } from '@/services/cycling-voice';
import { createCyclingActivitySettings,CyclingActivitySettings } from '@/repositories/cycling-activity-settings';
import { CYCLING_SETTINGS_KEY, DEFAULT_CYCLING_SETTINGS } from '@/repositories/cycling-settings';
import { VOICE_SETTING_KEY } from '@/repositories/activity-settings-keys';
import { createPaceWorkout,DEFAULT_PACE_SETTINGS } from '@/domain/pace-workout';
import type { OwnershipState } from '@/services/measurement-ownership';
import native from '../../../modules/run-announcer';
let mockStore:SqliteStore;
let mockState:OwnershipState;
jest.mock('@/repositories/cycling-database',()=>({cyclingDatabase:async()=>mockStore}));
jest.mock('@/services/measurement-ownership',()=>({MeasurementOwnership:{read:async()=>mockState}}));
jest.mock('../../../modules/run-announcer',()=>({__esModule:true,default:{activityVoiceVersion:()=>1,pacePeriodicVersion:()=>1,
 pacePeriodicState:()=>null,notifyBatch:jest.fn(),finishActivityGoalCues:jest.fn(()=>true),appendDiagnostic:jest.fn(),
 start:jest.fn(),stop:jest.fn(),updateClock:jest.fn(),updateDistance:jest.fn(),
 diagnostics:()=>({running:false,transitionRun:'',transitionIndex:0,ttsStatus:'READY',ttsStartedAt:0})}}));
function fixture(){
 const db=new DatabaseSync(':memory:');let failing=false;
 const connection:SqlConnection={execAsync:async sql=>{db.exec(sql);},runAsync:async(sql,...params)=>{
  if(failing&&sql.startsWith('INSERT INTO settings'))throw Error('synthetic settings failure');return db.prepare(sql).run(...params);},
  getAllAsync:async<T,>(sql:string,...params:(string|number|null)[])=>db.prepare(sql).all(...params) as T[]};
 return {db,store:new SqliteStore(connection,CYCLING_PROFILE.distance,CYCLING_PROFILE.pace),fail:()=>{failing=true;}};
}
const packets=()=>jest.mocked(native.notifyBatch!).mock.calls.map(([text])=>JSON.parse(text));
beforeEach(()=>jest.clearAllMocks());

test('live Cycling facade uses the shared coordinator for scoped lap/start/stop/finish notices',async()=>{
 const f=fixture(),start=1800000000000,clock=jest.spyOn(Date,'now').mockReturnValue(start);
 mockStore=f.store;mockState={version:1,generation:1,leases:{},binding:{purpose:'cycling',sessionId:'shared-cycle',generation:1,
  profileVersion:1,databaseKey:'runjourney-cycling.sqlite',startedAt:start,status:'ACTIVE'}};
 try{
  let run=await CyclingRepository.create('shared-cycle',new Date(start).toISOString(),DEFAULT_CYCLING_SETTINGS);
  run={...run,paceWorkout:createPaceWorkout({...DEFAULT_PACE_SETTINGS,enabled:true,voice:true},start)};
  await CyclingRepository.repository.saveActiveRun(run);
  await CyclingVoice.update(run,start,true);
  clock.mockReturnValue(start+300000);await CyclingRepository.ingest(Array.from({length:61},(_,i)=>({timestamp:start+i*5000,receivedAt:start+i*5000,
   latitude:35+i*101/111195,longitude:139,accuracy:5,speed:20.2})));
  clock.mockReturnValue(start+300000);run=(await CyclingRepository.getActive())!;await CyclingVoice.update(run);
  let notices=packets().flatMap(p=>p.notices);
  expect(notices.filter(n=>n.type==='RUN_STARTED')).toHaveLength(1);
  const lap=notices.find(n=>n.type==='FIVE_MINUTES');expect(lap.message).toContain('平均時速72.7');
  expect(lap.data.timeLapDistanceMeters).toBeCloseTo(6060,0);
  expect(notices.some(n=>n.type==='KILOMETER_LAP')).toBe(true);
  clock.mockReturnValue(start+301000);run=(await CyclingRepository.pause(true,start+301000))!;await CyclingVoice.update(run);
  clock.mockReturnValue(start+302000);run=(await CyclingRepository.pause(false,start+302000))!;await CyclingVoice.update(run);
  expect(packets().flatMap(p=>p.notices).some(n=>n.type==='BREAK'&&n.priority===100)).toBe(true);
  expect(packets().flatMap(p=>p.notices).some(n=>n.type==='RESUME'&&n.priority===100)).toBe(true);
  const before=jest.mocked(native.notifyBatch!).mock.calls.length;
  mockState={...mockState,binding:{...mockState.binding!,purpose:'running',databaseKey:'runjourney.sqlite'}};
  await expect(CyclingVoice.update(run)).rejects.toThrow('BINDING');expect(native.notifyBatch).toHaveBeenCalledTimes(before);
  mockState={...mockState,binding:{...mockState.binding!,purpose:'cycling',databaseKey:'runjourney-cycling.sqlite',status:'STOPPING'}};
  clock.mockReturnValue(start+303000);const ended=(await CyclingRepository.prepareFinish(new Date(start+303000).toISOString()))!;
  const saved=(await CyclingRepository.finish())!;await CyclingVoice.stop(ended);
  mockState={...mockState,binding:null};await CyclingVoice.finished(saved);
  notices=packets().flatMap(p=>p.notices);
  expect(notices.filter(n=>n.type==='RUN_GOAL_FINISHED')).toHaveLength(1);
  expect(packets().every(p=>p.runId==='cycling:shared-cycle')).toBe(true);
  expect(native.start).not.toHaveBeenCalled();expect(native.stop).not.toHaveBeenCalled();
 }finally{clock.mockRestore();f.db.close();}
});

test('periodic voice OFF is respected and missing distance is not fabricated or replayed',async()=>{
 const f=fixture(),start=1800001000000,clock=jest.spyOn(Date,'now').mockReturnValue(start);
 mockStore=f.store;mockState={version:1,generation:2,leases:{},binding:{purpose:'cycling',sessionId:'quiet-cycle',generation:2,
  profileVersion:1,databaseKey:'runjourney-cycling.sqlite',startedAt:start,status:'ACTIVE'}};
 try{
  await f.store.setSetting(CYCLING_SETTINGS_KEY,JSON.stringify({...DEFAULT_CYCLING_SETTINGS,voice:false}));
  let run=await CyclingRepository.create('quiet-cycle',new Date(start).toISOString(),{...DEFAULT_CYCLING_SETTINGS,voice:false});
  await CyclingVoice.update(run,start,true);
  // RUN_STARTED is an independent lifecycle notice in the shared Running contract.
  expect(packets().flatMap(p=>p.notices).map(n=>n.type)).toEqual(['RUN_STARTED']);
  await CyclingRepository.prepareFinish(new Date(start+1000).toISOString());await CyclingRepository.finish();
  mockState={...mockState,binding:{...mockState.binding!,status:'STOPPING'}};await CyclingVoice.stop({...run,endedAt:new Date(start+1000).toISOString()});
  const next=start+2000;clock.mockReturnValue(next);
  mockState={version:1,generation:3,leases:{},binding:{purpose:'cycling',sessionId:'stale-cycle',generation:3,
   profileVersion:1,databaseKey:'runjourney-cycling.sqlite',startedAt:next,status:'ACTIVE'}};
  await f.store.setSetting(CYCLING_SETTINGS_KEY,JSON.stringify(DEFAULT_CYCLING_SETTINGS));
  run=await CyclingRepository.create('stale-cycle',new Date(next).toISOString(),DEFAULT_CYCLING_SETTINGS);
  await CyclingVoice.update(run);
  clock.mockReturnValue(next+300000);await CyclingRepository.ingest(Array.from({length:60},(_,i)=>({timestamp:next+i*5000,receivedAt:next+i*5000,
   latitude:35+i*20/111195,longitude:139,accuracy:5,speed:4})));
  run=(await CyclingRepository.getActive())!;clock.mockReturnValue(next+300000);await CyclingVoice.update(run);
  clock.mockReturnValue(next+360000);await CyclingVoice.update(run);
  const reports=packets().flatMap(p=>p.notices).filter(n=>n.type==='FIVE_MINUTES');
  expect(reports).toHaveLength(1);
  // Shared Running contract reports the elapsed interval with received distance;
  // it never fabricates the missing boundary fix or replays the old interval.
  expect(reports[0].data.timeLapDistanceMeters).toBeCloseTo(run.distanceMeters,6);
  expect(reports[0].data.timeLapDistanceMeters).toBeLessThan(1200);
  const ended=(await CyclingRepository.prepareFinish(new Date(next+360000).toISOString()))!;await CyclingRepository.finish();
  mockState={...mockState,binding:{...mockState.binding!,status:'STOPPING'}};await CyclingVoice.stop(ended);
 }finally{clock.mockRestore();f.db.close();}
});

test('Cycle shared settings preserve legacy values, unknown fields and another DB through failures',async()=>{
 const a=fixture(),b=fixture();
 try{
  const settings=createCyclingActivitySettings(async()=>a.store),beforeB=JSON.stringify(await b.store.snapshot());
  await a.store.setSetting(CYCLING_SETTINGS_KEY,JSON.stringify({...DEFAULT_CYCLING_SETTINGS,map:true,futureField:{kept:true}}));
  expect(await settings.storage.getItem(VOICE_SETTING_KEY)).toBe('on');
  await settings.storage.setItem(VOICE_SETTING_KEY,'off');await settings.run.save({autoStop:true,break:false});
  expect(JSON.parse((await a.store.getSetting(CYCLING_SETTINGS_KEY))!)).toMatchObject({map:true,voice:false,autoStop:true,futureField:{kept:true}});
  expect(await settings.run.get()).toEqual({autoStop:true,break:false});expect(await a.store.getSetting(VOICE_SETTING_KEY)).toBeNull();
  const before=JSON.stringify(await a.store.snapshot());a.fail();await expect(settings.run.save({autoStop:false,break:true})).rejects.toThrow('settings failure');
  expect(JSON.stringify(await a.store.snapshot())).toBe(before);expect(JSON.stringify(await b.store.snapshot())).toBe(beforeB);
 }finally{a.db.close();b.db.close();}
});

test('failed start-control delivery retries on the next update without losing the draft',async()=>{
 const f=fixture(),start=1800002000000,clock=jest.spyOn(Date,'now').mockReturnValue(start);
 mockStore=f.store;mockState={version:1,generation:4,leases:{},binding:{purpose:'cycling',sessionId:'retry-cycle',generation:4,
  profileVersion:1,databaseKey:'runjourney-cycling.sqlite',startedAt:start,status:'ACTIVE'}};
 try{
  const run=await CyclingRepository.create('retry-cycle',new Date(start).toISOString(),DEFAULT_CYCLING_SETTINGS);
  jest.mocked(native.notifyBatch!).mockImplementationOnce(()=>undefined).mockImplementationOnce(()=>{throw Error('synthetic start delivery');});
  await CyclingVoice.update(run);await CyclingVoice.update(run);
  expect(packets().filter(p=>p.activityControl==='start').length).toBeGreaterThanOrEqual(2);
  expect((await f.store.getDraft())?.id).toBe('retry-cycle');
  const ended=(await CyclingRepository.prepareFinish(new Date(start+1000).toISOString()))!;await CyclingRepository.finish();
  mockState={...mockState,binding:{...mockState.binding!,status:'STOPPING'}};await CyclingVoice.stop(ended);
 }finally{clock.mockRestore();f.db.close();}
});

test.each([false,true])('cold restore follows the sport voice preference after live-controls rollout, keeping RUN metadata voice=%s',async voice=>{
 const f=fixture(),start=1800005000000,clock=jest.spyOn(Date,'now').mockReturnValue(start);
 const id='cold-snapshot-'+voice,generation=voice?6:5;
 mockStore=f.store;mockState={version:1,generation,leases:{},binding:{purpose:'cycling',sessionId:id,generation,
  profileVersion:1,databaseKey:'runjourney-cycling.sqlite',startedAt:start,status:'ACTIVE'}};
 try{
  let run=await CyclingRepository.create(id,new Date(start).toISOString(),{...DEFAULT_CYCLING_SETTINGS,voice});
  await f.store.setSetting(CYCLING_SETTINGS_KEY,JSON.stringify({...DEFAULT_CYCLING_SETTINGS,voice:!voice}));
  clock.mockReturnValue(start+300000);await CyclingRepository.ingest(Array.from({length:61},(_,i)=>({timestamp:start+i*5000,receivedAt:start+i*5000,
   latitude:35+i*20/111195,longitude:139,accuracy:5,speed:4})));
  run=(await CyclingRepository.getActive())!;await CyclingVoice.update(run);
  expect(packets().flatMap(p=>p.notices).filter(n=>n.type==='FIVE_MINUTES')).toHaveLength(voice?0:1);
  expect(await f.store.getDraft()).toMatchObject({cyclingSettings:{...DEFAULT_CYCLING_SETTINGS,voice}});
  const ended=(await CyclingRepository.prepareFinish(new Date(start+300000).toISOString()))!;await CyclingRepository.finish();
  mockState={...mockState,binding:{...mockState.binding!,status:'STOPPING'}};await CyclingVoice.stop(ended);
 }finally{clock.mockRestore();f.db.close();}
});


test('Cycling fast PACE, clock configuration, live voice OFF and GoalCues use the shared pipeline independently',async()=>{
 const f=fixture(),start=1800020000000,clock=jest.spyOn(Date,'now').mockReturnValue(start),id='all-voice-cycle';
 const oldCursor=native.pacePeriodicState;let accepted=0;
 native.pacePeriodicState=()=>JSON.stringify({acceptedThrough:accepted,activeFromMs:start});
 jest.mocked(native.notifyBatch!).mockImplementation(text=>{for(const notice of JSON.parse(text).notices??[]){const snapshot=notice.data?.pacePeriodicSnapshot;if(snapshot)accepted=Math.max(accepted,snapshot.slot);}});
 mockStore=f.store;mockState={version:1,generation:20,leases:{},binding:{purpose:'cycling',sessionId:id,generation:20,profileVersion:1,databaseKey:'runjourney-cycling.sqlite',startedAt:start,status:'ACTIVE'}};
 try{
  const settings=createCyclingActivitySettings(async()=>f.store);
  await CyclingActivitySettings.clock.save({enabled:true,minutes:5});await settings.cues.save({turnaround:true,countdown:true});
  let run=await CyclingRepository.create(id,new Date(start).toISOString(),DEFAULT_CYCLING_SETTINGS);
  run={...run,finishGoal:{kind:'time',activeMs:360000},finishAutoEnabled:true,paceWorkout:createPaceWorkout({...DEFAULT_PACE_SETTINGS,enabled:true,voice:true,voiceIntervalSec:60,distanceKm:50,paceSecPerKm:90},start,CYCLING_PROFILE.pace)};
  await CyclingRepository.repository.saveActiveRun(run);await CyclingVoice.update(run,start,true);
  await expect(CyclingVoicePreferences.test()).rejects.toThrow('計測中');
  for(let second=0;second<=360;second+=5){
   clock.mockReturnValue(start+second*1000);
   await CyclingRepository.ingest([{timestamp:start+second*1000,receivedAt:start+second*1000,latitude:35+second*10/111195,longitude:139,accuracy:5,speed:10}]);
   run=(await CyclingRepository.getActive())!;
   if(second===240)await CyclingVoicePreferences.setEnabled(false,run);
   await CyclingVoice.update(run);await CyclingGoalCues.update(run);
  }
  const notices=packets().flatMap(p=>p.notices),pace=notices.filter(n=>n.data?.pacePeriodicSnapshot);
  expect(pace).toHaveLength(6);expect(pace.every(n=>n.data.pacePeriodicSnapshot.intervalNumeric&&n.data.pacePeriodicSnapshot.cumulativeNumeric)).toBe(true);
  expect(new Set(pace.map(n=>n.id)).size).toBe(6);
  expect(notices.filter(n=>n.type==='FIVE_MINUTES')).toHaveLength(0);
  expect(notices.filter(n=>n.type==='TURNAROUND')).toHaveLength(1);
  expect(notices.some(n=>n.type==='GOAL_COUNTDOWN')).toBe(true);
  expect(packets().some(p=>p.clock?.enabled&&p.clock.minutes===5)).toBe(true);
  expect((await f.store.getDraft())?.paceWorkout?.workout.segments[0].targetPaceSecPerKm).toBe(90);
  const ended=(await CyclingRepository.prepareFinish(new Date(start+360000).toISOString()))!;await CyclingRepository.finish();
  mockState={...mockState,binding:{...mockState.binding!,status:'STOPPING'}};await CyclingVoice.stop(ended);
 }finally{await CyclingActivitySettings.clock.save({enabled:false,minutes:10});native.pacePeriodicState=oldCursor;jest.mocked(native.notifyBatch!).mockReset();clock.mockRestore();f.db.close();}
});
