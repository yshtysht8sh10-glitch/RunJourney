/// <reference types="node" />
import { DatabaseSync } from 'node:sqlite';
import { createActivityService } from '@/services/activity-service';
import { createActivityRepository } from '@/repositories/activity-repository';
import { SqliteStore, type SqlConnection } from '@/repositories/sqlite-store';
import { RUNNING_PROFILE, CYCLING_PROFILE, GENERIC_PROFILE, type MeasurementProfile } from '@/domain/measurement-profile';
import { RunSettings } from '@/repositories/run-settings';
import { PaceSettingsRepository } from '@/repositories/pace-settings';
import { ClockSettingsRepository } from '@/repositories/clock-settings';
import { FinishSettings } from '@/repositories/finish-settings';
import { TopSettingsRepository } from '@/repositories/top-settings';
import { VoiceAnnouncement } from '@/services/voice-announcement';
import { AdaptiveAudio } from '@/services/adaptive-audio';
import { FinishClock } from '@/services/finish-clock';
import { SensorDiagnostics } from '@/services/sensor-diagnostics';
jest.mock('@/services/measurement-sessions',()=>({measurementOwnershipAvailable:()=>false,MeasurementSessions:{}}));
jest.mock('expo-crypto',()=>({randomUUID:()=> 'same-id'}));
function fixture(profile:MeasurementProfile) {
  const native = new DatabaseSync(':memory:');
  const connection:SqlConnection={execAsync:async sql=>{native.exec(sql);},
    runAsync:async(sql,...params)=>native.prepare(sql).run(...params),
    getAllAsync:async<T,>(sql:string,...params:(string|number|null)[])=>native.prepare(sql).all(...params) as T[]};
  const store=new SqliteStore(connection,profile.distance),repository=createActivityRepository(async()=>store,{profile});
  const gps={assertAvailable:async()=>{},requestPermissions:async()=>{},canRestore:async()=>false,
    shouldRefresh:async()=>false,start:async()=>{},stop:jest.fn(async()=>{})};
  const dependencies={profile,gps,repository,runSettings:RunSettings,paceSettings:PaceSettingsRepository,
    clockSettings:ClockSettingsRepository,finishSettings:FinishSettings,topSettings:TopSettingsRepository,
    voice:{...VoiceAnnouncement,stop:jest.fn(),finished:jest.fn(async()=>{})},
    audio:{...AdaptiveAudio,finish:jest.fn()},finishClock:{...FinishClock,stop:jest.fn()},
    sensors:{...SensorDiagnostics,end:jest.fn()}};
  return {native,store,repository,dependencies,service:createActivityService(dependencies)};
}
const seed=()=>({id:'same-id',startedAt:new Date(Date.now()-60000).toISOString(),createdAt:'',updatedAt:'',distanceMeters:0,points:[]});

test.each(['id','startedAt'] as const)('initialization cannot mutate the fixed %s even in place',async field=>{
 const f=fixture(RUNNING_PROFILE);
 const service=createActivityService({...f.dependencies,async initializeRun(run){run[field]='changed';return run;}});
 try{await expect(service.startRun()).rejects.toThrow('識別情報');expect(await f.store.getDraft()).toBeNull();}
 finally{f.native.close();}
});

test('fresh START does not overwrite a same-ID draft committed during settings I/O',async()=>{
 const f=fixture(RUNNING_PROFILE);
 const preserved={...seed(),features:{autoStop:true,break:true},finishGoal:{kind:'time' as const,activeMs:600000}};
 const settings=jest.spyOn(f.dependencies.finishSettings,'get').mockImplementationOnce(async()=>{
  await f.repository.saveActiveRun(preserved);return {kind:'manual'};
 });
 try{
  await expect(f.service.startRun()).rejects.toThrow('未終了記録');
  expect(await f.store.getDraft()).toEqual(preserved);
 }finally{settings.mockRestore();f.native.close();}
});

test('same-ID services isolate STOP failure/retry, listeners and committed history',async()=>{
 const a=fixture(RUNNING_PROFILE),b=fixture(CYCLING_PROFILE);
 try{
  await a.repository.saveActiveRun(seed());await b.repository.saveActiveRun(seed());
  const onA=jest.fn(),onB=jest.fn();a.service.subscribeFinish(onA);b.service.subscribeFinish(onB);
  jest.spyOn(a.repository,'finishActiveRun').mockRejectedValueOnce(Error('synthetic save failure'));
  await expect(a.service.stopRun()).rejects.toThrow('synthetic save failure');
  expect(await a.store.list()).toEqual([]);expect(await a.store.getDraft()).toMatchObject({id:'same-id'});
  expect(await b.service.stopRun()).toMatchObject({id:'same-id'});
  expect(onA).toHaveBeenCalledTimes(1);expect(onA.mock.calls[0][0]).toBeNull();expect(onB).toHaveBeenCalledTimes(1);
  const beforeB=JSON.stringify(await b.store.snapshot());
  expect(await a.service.stopRun()).toMatchObject({id:'same-id'});
  expect(JSON.stringify(await b.store.snapshot())).toBe(beforeB);
  expect(await a.service.getActiveRun()).toBeNull();expect(onA).toHaveBeenCalledTimes(2);
  expect(a.dependencies.gps.stop).toHaveBeenCalledTimes(2);expect(b.dependencies.gps.stop).toHaveBeenCalledTimes(1);
  expect(()=>createActivityService({...a.dependencies,profile:GENERIC_PROFILE})).toThrow();
 }finally{a.native.close();b.native.close();}
});
