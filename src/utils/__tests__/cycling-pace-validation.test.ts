/// <reference types="node" />
import {DatabaseSync} from 'node:sqlite';
import {CYCLING_PROFILE,RUNNING_PROFILE} from '@/domain/measurement-profile';
import {DEFAULT_PACE_SETTINGS,createPaceWorkout,validPaceSettings,validPaceState,safePaceMetadata,createPaceAdvancer} from '@/domain/pace-workout';
import {paceSchedule,pacePeriodicSnapshots} from '@/domain/pace-periodic';
import {createPaceSettings} from '@/repositories/pace-settings';
import {createCyclingActivitySettings} from '@/repositories/cycling-activity-settings';
import {SqliteStore,type SqlConnection} from '@/repositories/sqlite-store';
import type {ActiveRun} from '@/types/run';
const settings={...DEFAULT_PACE_SETTINGS,enabled:true,voice:true,distanceKm:50,paceSecPerKm:90,voiceIntervalSec:60};
const at=1800100000000;
function fixture(){
 const db=new DatabaseSync(':memory:');
 const sql:SqlConnection={execAsync:async q=>{db.exec(q);},runAsync:async(q,...args)=>db.prepare(q).run(...args),
  getAllAsync:async<T,>(q:string,...args:(string|number|null)[])=>db.prepare(q).all(...args) as T[]};
 return {db,store:new SqliteStore(sql,CYCLING_PROFILE.distance,CYCLING_PROFILE.pace)};
}
test('Cycling faster targets are allowed only by its profile, Running limits remain unchanged',()=>{
 expect(validPaceSettings(settings)).toBe(false);expect(validPaceSettings(settings,CYCLING_PROFILE.pace)).toBe(true);
 expect(validPaceSettings({...settings,paceSecPerKm:33},CYCLING_PROFILE.pace)).toBe(false);
 expect(validPaceSettings({...settings,paceSecPerKm:34},CYCLING_PROFILE.pace)).toBe(true);
 expect(validPaceSettings({...settings,paceSecPerKm:120},RUNNING_PROFILE.pace)).toBe(true);
 for(const bad of [NaN,Infinity,0,-1,1801])expect(validPaceSettings({...settings,paceSecPerKm:bad},CYCLING_PROFILE.pace)).toBe(false);
});
test('fixed settings and SQLite writer/reader preserve a Cycling target across re-open without accepting it as Running',async()=>{
 const {db,store}=fixture();
 try{
  await store.initialize();await store.setSetting('canary','untouched');
  const ports=createCyclingActivitySettings(async()=>store);await ports.pace.save(settings);
  expect(await createCyclingActivitySettings(async()=>store).pace.get()).toEqual(settings);
  const workout=createPaceWorkout(settings,at,CYCLING_PROFILE.pace)!;
  expect(validPaceState(workout)).toBe(false);expect(validPaceState(workout,CYCLING_PROFILE.pace)).toBe(true);
  expect(safePaceMetadata(workout)).toBeUndefined();expect(safePaceMetadata(workout,CYCLING_PROFILE.pace)).toEqual(workout);
  const run:ActiveRun={id:'same-id',startedAt:new Date(at).toISOString(),createdAt:'',updatedAt:'',distanceMeters:0,points:[],events:[],paceWorkout:workout};
  await store.saveDraft(run);expect((await store.getDraft())?.paceWorkout).toEqual(workout);
  expect(await store.getSetting('canary')).toBe('untouched');
  const memory=new Map<string,string>();const defaultReader=createPaceSettings({getItem:async key=>memory.get(key)??null,setItem:async(key,value)=>{memory.set(key,value);}});
  await expect(defaultReader.save(settings)).rejects.toThrow('ペース2〜30');
 }finally{db.close();}
});
test('the shared advancer and fixed periodic pipeline generate Cycling interval/cumulative numbers without weakening Running validation',()=>{
 const workout=createPaceWorkout(settings,at,CYCLING_PROFILE.pace)!;
 let run:ActiveRun={id:'cycle',startedAt:new Date(at).toISOString(),createdAt:'',updatedAt:'',distanceMeters:1800,points:[],events:[],features:{autoStop:false,break:true},paceWorkout:workout};
 for(let second=0;second<=180;second+=5)run.points.push({timestamp:at+second*1000,latitude:35+second*10/111195,longitude:139,accuracy:5,speed:10});
 const advance=createPaceAdvancer(CYCLING_PROFILE.distance,CYCLING_PROFILE.pace);run=advance(run,at+180000,true);
 expect(run.paceWorkout?.evaluatedAt).toBe(at+180000);
 expect(paceSchedule(run)).toBeUndefined();expect(paceSchedule(run,CYCLING_PROFILE.pace)?.targetSecPerKm).toBe(90);
 const notices=pacePeriodicSnapshots(run,at+180000,{acceptedThrough:0,activeFromMs:at},CYCLING_PROFILE.distance,CYCLING_PROFILE.pace);
 expect(notices).toHaveLength(3);expect(notices.every(n=>n.intervalNumeric&&n.cumulativeNumeric)).toBe(true);
 expect(notices[2].savingsSec).toBeCloseTo(-18,0);
});
