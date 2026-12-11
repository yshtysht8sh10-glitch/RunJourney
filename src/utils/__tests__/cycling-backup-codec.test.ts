/// <reference types="node" />
import {DatabaseSync} from 'node:sqlite';
import {createHash} from 'node:crypto';
import {CYCLING_BACKUP_CODEC} from '@/services/cycling-backup-codec';
import {RUNNING_BACKUP_CODEC} from '@/services/run-export';
import {CYCLING_PROFILE,RUNNING_PROFILE} from '@/domain/measurement-profile';
import {DEFAULT_CYCLING_SETTINGS} from '@/repositories/cycling-settings';
import {SqliteStore,canonical,type SqlConnection} from '@/repositories/sqlite-store';
import {encodeBackup} from '@/repositories/sqlite-backup';
import {serializeBackup} from '@/utils/run-backup';
import {pagedFileLines} from '@/domain/paged-file';
const digest=async(text:string)=>createHash('sha256').update(text).digest('hex');
const date=new Date(0).toISOString(),end=new Date(5000).toISOString();
const record={id:'same-id',startedAt:date,endedAt:end,createdAt:'',updatedAt:'',distanceMeters:100,points:[{timestamp:0,latitude:35,longitude:139,speed:20},{timestamp:5000,latitude:35+100/111195,longitude:139,speed:20}],opaque:{future:['保全',null,12]}};
function fixture(profile=CYCLING_PROFILE){
 const db=new DatabaseSync(':memory:');const sql:SqlConnection={execAsync:async q=>{db.exec(q);},runAsync:async(q,...args)=>db.prepare(q).run(...args),getAllAsync:async<T,>(q:string,...args:(string|number|null)[])=>db.prepare(q).all(...args) as T[]};
 return {db,store:new SqliteStore(sql,profile.distance,profile.pace)};
}
async function seed(store:SqliteStore){
 const own={...record,cyclingSettings:DEFAULT_CYCLING_SETTINGS};await store.saveDraft(own);await store.complete(own);
 const trashed={...own,id:'cycle-trash',trashedAt:1000};await store.saveDraft(trashed);await store.complete(trashed);
 const {endedAt:_end,...draft}=own;await store.saveDraft({...draft,id:'cycle-draft',points:[],distanceMeters:0});
 await store.setSetting('@runjourney/opaque-future','preserve');await store.db.runAsync('UPDATE runs SET protected=1 WHERE id=?','same-id');
}
test('Cycling round trip uses the shared snapshot restoration and preserves raw GPS, draft, trash, settings and protection',async()=>{
 const source=fixture(),target=fixture(),running=fixture(RUNNING_PROFILE);
 try{
  await source.store.initialize();await target.store.initialize();await running.store.initialize();await seed(source.store);
  await running.store.saveDraft({...record,points:[],distanceMeters:0});await running.store.complete({...record,points:[],distanceMeters:0});await running.store.setSetting('@runjourney/canary','running');
  const before=JSON.stringify(await running.store.snapshot()),snapshot=await source.store.snapshot();
  const text=await CYCLING_BACKUP_CODEC.encode(source.store,digest,date),decoded=await CYCLING_BACKUP_CODEC.decode(text,digest);
  expect(JSON.parse(text)).toMatchObject({format:'runjourney-cycling-sqlite-backup',activity:'cycling',schemaVersion:1});
  expect(decoded.snapshot).toEqual(snapshot);await target.store.restore(decoded.snapshot!);expect(await target.store.snapshot()).toEqual(snapshot);
  expect(JSON.stringify(await running.store.snapshot())).toBe(before);
 }finally{source.db.close();target.db.close();running.db.close();}
});
test('cross-sport and legacy Running formats are rejected in both directions',async()=>{
 const cycle=fixture(),running=fixture(RUNNING_PROFILE);
 try{
  await cycle.store.initialize();await running.store.initialize();await seed(cycle.store);await running.store.saveDraft(record);await running.store.complete(record);
  const c=await CYCLING_BACKUP_CODEC.encode(cycle.store,digest,date),r=await encodeBackup(running.store,digest,date);
  await expect(RUNNING_BACKUP_CODEC.decode(c,digest)).rejects.toThrow();
  await expect(CYCLING_BACKUP_CODEC.decode(r,digest)).rejects.toThrow('運動種別');
  await expect(CYCLING_BACKUP_CODEC.decode(serializeBackup([record],{},0),digest)).rejects.toThrow('運動種別');
  await expect(CYCLING_BACKUP_CODEC.encode(running.store,digest,date)).rejects.toThrow();
  expect((await RUNNING_BACKUP_CODEC.decode(r,digest)).snapshot?.runs).toHaveLength(1);
 }finally{cycle.db.close();running.db.close();}
});
test('kind/version and corruption are rejected before restore, including inner corruption with a recomputed outer checksum',async()=>{
 const source=fixture();try{
  await source.store.initialize();await seed(source.store);const text=await CYCLING_BACKUP_CODEC.encode(source.store,digest,date),original=JSON.stringify(await source.store.snapshot());
  for(const patch of [{activity:'running'},{schemaVersion:2},{extra:'unknown'}])await expect(CYCLING_BACKUP_CODEC.decode(JSON.stringify({...JSON.parse(text),...patch}),digest)).rejects.toThrow();
  const envelope=JSON.parse(text);envelope.payload.snapshot.runs[0].distanceMeters++;
  await expect(CYCLING_BACKUP_CODEC.decode(JSON.stringify(envelope),digest)).rejects.toThrow('SHA-256');
  const {sha256:_hash,...body}=envelope;envelope.sha256=await digest(canonical(body));
  await expect(CYCLING_BACKUP_CODEC.decode(JSON.stringify(envelope),digest)).rejects.toThrow('SHA-256');
  expect(JSON.stringify(await source.store.snapshot())).toBe(original);
 }finally{source.db.close();}
});
test('paged exports preserve the old Running header and give Cycling an incompatible explicit header',async()=>{
 const running=pagedFileLines([]),cycling=pagedFileLines([],'cycling');
 expect(JSON.parse((await running.next()).value!)).toEqual({format:'runjourney-paged',schemaVersion:2});
 expect(JSON.parse((await cycling.next()).value!)).toEqual({format:'runjourney-cycling-paged',schemaVersion:2,activity:'cycling'});
 await expect(pagedFileLines([],'other' as never).next()).rejects.toThrow('運動種別');
});
