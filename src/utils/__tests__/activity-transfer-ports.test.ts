/// <reference types="node" />
import {createHash} from 'node:crypto';
import * as Picker from 'expo-document-picker';
import * as Sharing from 'expo-sharing';
import {createRunExport,RUNNING_BACKUP_CODEC} from '@/services/run-export';
import {createPagedRunExport} from '@/services/paged-export';
import {createNativeQueue} from '@/sync/native-queue';
import type {syncClient} from '@/sync/firebase';
import {sourceFromRun} from '@/domain/pages';
import type {PagedRemote} from '@/sync/paged-protocol';
import {serializeBackup} from '@/utils/run-backup';
import {encodeBackup} from '@/repositories/sqlite-backup';
import {SqliteStore} from '@/repositories/sqlite-store';
import {connection,resetNative} from '@/test/native-driver';

jest.mock('expo-document-picker',()=>({getDocumentAsync:jest.fn()}));
jest.mock('expo-sharing',()=>({isAvailableAsync:jest.fn(async()=>false),shareAsync:jest.fn()}));
const record={id:'same-id',startedAt:new Date(0).toISOString(),endedAt:new Date(1000).toISOString(),distanceMeters:0,points:[],createdAt:'',updatedAt:''};
const digest=async(text:string)=>createHash('sha256').update(text).digest('hex');
beforeEach(()=>{resetNative();jest.clearAllMocks();});

test('Cycling without its approved codec refuses backup/import/page export before any I/O',async()=>{
 const open=jest.fn(),source=jest.fn(),port=createRunExport({kind:'cycling',open});
 expect(port.available).toBe(false);await expect(port.exportBackup()).rejects.toThrow('未接続');
 await expect(port.exportAnalysis(record)).rejects.toThrow('未接続');await expect(port.exportVoiceLog('[]')).rejects.toThrow('未接続');
 await expect(port.pickBackup()).rejects.toThrow('未接続');await expect(createPagedRunExport(source,false)('same-id')).rejects.toThrow('未接続');
 expect(open).not.toHaveBeenCalled();expect(source).not.toHaveBeenCalled();expect(Picker.getDocumentAsync).not.toHaveBeenCalled();expect(Sharing.shareAsync).not.toHaveBeenCalled();
 expect(()=>createRunExport({kind:'cycling',open,codec:RUNNING_BACKUP_CODEC})).toThrow('種別');
});

test('fixed export port cannot be redirected by changing the constructor options later',async()=>{
 const store=new SqliteStore(connection),other=jest.fn(),open=jest.fn(async()=>store),encode=jest.fn(async(value:SqliteStore)=>JSON.stringify({provided:!!value}));
 const options={kind:'running' as const,open,codec:{...RUNNING_BACKUP_CODEC,encode}};
 const port=createRunExport(options);options.open=other;
 await expect(port.exportBackup()).rejects.toThrow('共有');expect(open).toHaveBeenCalledTimes(1);expect(other).not.toHaveBeenCalled();expect(encode.mock.calls[0][0]).toBe(store);
});

test('Running v1/v2 backup parsing and authenticated raw snapshot remain compatible',async()=>{
 const store=new SqliteStore(connection);await store.saveDraft(record);await store.complete(record);await store.setSetting('@runjourney/canary','saved');
 const before=await store.snapshot();const text=await encodeBackup(store,digest);
 const decoded=await RUNNING_BACKUP_CODEC.decode(text,digest);expect(decoded.snapshot).toEqual(before);expect(decoded.backup.runs).toEqual(before.runs);
 expect((await RUNNING_BACKUP_CODEC.decode(serializeBackup([record],{},1),digest)).backup.runs).toEqual([record]);
 expect(await store.snapshot()).toEqual(before);
});

test('queue factories keep same-owner same-ID persistence and remote ports independent',async()=>{
 const client={auth:{currentUser:{uid:'same-owner'},app:{options:{projectId:'synthetic-project'}}}} as unknown as ReturnType<typeof syncClient>;
 const make=()=>{
  const disk=new Map<string,string>(),published=new Map<string,unknown>(),blobs=new Map<string,string>();
  const source=jest.fn(()=>sourceFromRun(record));
  const remote:PagedRemote={get:async()=>null,list:async()=>[],getBlob:async key=>blobs.get(key)??null,
   putBlob:async(key,text)=>{blobs.set(key,text);},publish:async header=>{published.set(header.id,header);}};
  const deps={storage:{getItem:async(key:string)=>disk.get(key)??null,setItem:async(key:string,value:string)=>{disk.set(key,value);}},source,
   client:()=>client,transport:()=>remote};
  return {disk,published,source,deps,queue:createNativeQueue(deps)};
 };
 const a=make(),b=make(),qa=await a.queue('emulator','unused','same-owner'),qb=await b.queue('emulator','unused','same-owner');
 expect(await a.queue('emulator','unused','same-owner')).toBe(qa);expect(qa).not.toBe(qb);
 await qa.enqueue(record.id);expect(a.disk.size).toBe(1);expect(b.disk.size).toBe(0);await qb.enqueue(record.id);
 const bBefore=JSON.stringify([...b.disk]);await qa.flush(Date.now(),true);expect(a.published.size).toBe(1);expect(b.published.size).toBe(0);expect(JSON.stringify([...b.disk])).toBe(bBefore);
 expect([...a.disk.keys()][0]).toBe('@runjourney/sync/paged-v2/emulator/synthetic-project/same-owner');
 await expect(a.queue('emulator','unused','wrong-owner')).rejects.toThrow('認証');
});
