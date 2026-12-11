/// <reference types="node" />
import {DatabaseSync} from 'node:sqlite';
import {SqliteStore,type SqlConnection} from '@/repositories/sqlite-store';
import {RunRepository} from '@/repositories/run-repository';
import {CyclingRecorder} from '@/repositories/cycling-recorder';
import {CYCLING_PROFILE,RUNNING_PROFILE} from '@/domain/measurement-profile';
import {DEFAULT_CYCLING_SETTINGS} from '@/repositories/cycling-settings';
let mockRunning:SqliteStore,mockCycling:SqliteStore,mockGate:{token:string;purpose:string}|null=null,mockOwner:string|null=null;
const mockCalls:string[]=[];
jest.mock('@/repositories/database',()=>({database:async()=>mockRunning}));
jest.mock('expo-location',()=>({hasStartedLocationUpdatesAsync:async()=>false}));
jest.mock('../../../modules/legacy-storage-reader',()=>({__esModule:true,default:{activityMetadata:async(kind:string)=>{const draft=await(kind==='running'?mockRunning:mockCycling).getDraft();return {rows:draft?[draft]:[],exists:true};}}}));
jest.mock('../../../modules/run-announcer',()=>({__esModule:true,default:{measurementMaintenance:async(action:string,payload:string)=>{
 const value=JSON.parse(payload);mockCalls.push(action+':'+(value.purpose??mockGate?.purpose));
 if(action==='begin'){if(mockGate||mockOwner)throw Error('OWNERSHIP_MAINTENANCE_BUSY');mockGate={purpose:value.purpose,token:'ticket'};return JSON.stringify({token:'ticket'});}
 if(!mockGate||value.token!==mockGate.token)throw Error('token');mockOwner=value.draft?mockGate.purpose:null;mockGate=null;return JSON.stringify({completed:true});
}}}));
function fixture(cycling=false){const db=new DatabaseSync(':memory:');const sql:SqlConnection={execAsync:async q=>{db.exec(q);},runAsync:async(q,...args)=>db.prepare(q).run(...args),getAllAsync:async<T,>(q:string,...args:(string|number|null)[])=>db.prepare(q).all(...args) as T[]};const profile=cycling?CYCLING_PROFILE:RUNNING_PROFILE;return {db,store:new SqliteStore(sql,profile.distance,profile.pace)};}
const draft=(id:string)=>({id,startedAt:new Date(1000).toISOString(),createdAt:'',updatedAt:'',distanceMeters:0,points:[],cyclingSettings:DEFAULT_CYCLING_SETTINGS});
beforeEach(()=>{mockGate=null;mockOwner=null;mockCalls.length=0;});
test.each(['running','cycling'] as const)('%s restore blocks the opposite actual repository before any SQLite draft write',async first=>{
 const r=fixture(),c=fixture(true);mockRunning=r.store;mockCycling=c.store;
 try{
  await r.store.initialize();await c.store.initialize();
  const cycle=new CyclingRecorder(async()=>c.store).repository;
  const firstStore=first==='running'?r.store:c.store,otherStore=first==='running'?c.store:r.store;
  const firstRepo=first==='running'?RunRepository:cycle,otherRepo=first==='running'?cycle:RunRepository;
  const original=firstStore.restore.bind(firstStore);let enter!:()=>void,release!:()=>void;
  const entered=new Promise<void>(resolve=>{enter=resolve;}),hold=new Promise<void>(resolve=>{release=resolve;});
  const spy=jest.spyOn(firstStore,'restore').mockImplementation(async value=>{enter();await hold;return original(value);});
  const snapshot={runs:[],draft:draft('first-'+first),settings:{},protectedIds:[]};
  const pending=firstRepo.restoreSnapshot(snapshot);await entered;
  await expect(otherRepo.restoreSnapshot({...snapshot,draft:draft('second')})).rejects.toThrow('復元処理中');
  await expect(otherRepo.importRuns([])).rejects.toThrow('復元処理中');
  expect(await otherStore.getDraft()).toBeNull();
  release();await pending;spy.mockRestore();
  expect((await firstStore.getDraft())!.id).toBe('first-'+first);expect(await otherStore.getDraft()).toBeNull();expect(mockOwner).toBe(first);
  expect(mockCalls).toContain('begin:'+first);expect(mockCalls).toContain('complete:'+first);
 }finally{r.db.close();c.db.close();}
});
