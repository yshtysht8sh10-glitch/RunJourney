import { createActivityAnnouncer } from '@/services/activity-announcer';
import type { OwnershipState } from '@/services/measurement-ownership';
type Announcer=typeof import('../../../modules/run-announcer').default;
function fixture(){
 let owner:OwnershipState={version:1,generation:4,leases:{},binding:{purpose:'cycling',sessionId:'same-id',generation:4,
  profileVersion:1,databaseKey:'runjourney-cycling.sqlite',startedAt:1000,status:'ACTIVE'}};
 const notifyBatch=jest.fn(),report=jest.fn();
 const native:Announcer={activityVoiceVersion:()=>1,notifyBatch,start:jest.fn(),stop:jest.fn(),updateClock:jest.fn(),
  updateDistance:jest.fn(),transition:jest.fn(),updateAnnouncement:jest.fn(),test:jest.fn(),
  diagnostics:()=>({running:false,transitionRun:'',transitionIndex:0,ttsStatus:'READY',ttsStartedAt:0}),
  pacePeriodicState:jest.fn(()=>'null'),finishActivityGoalCues:jest.fn(()=>true)};
 const adapter=createActivityAnnouncer('cycling',native,async()=>owner,report);
 return {native,notifyBatch,report,adapter,setOwner:(value:OwnershipState)=>{owner=value;},getOwner:()=>owner,
  packets:()=>notifyBatch.mock.calls.map(([text])=>JSON.parse(text))};
}
test('scoped clock/start/distance/stop never invoke global Native controls',async()=>{
 const f=fixture(),bridge=f.adapter.forRun('same-id',4);
 bridge.updateClock(100,false,100);bridge.start(1000,300000);bridge.updateDistance(20);bridge.stop();await f.adapter.flush();
 expect(f.packets().map(p=>p.activityControl)).toEqual(['clock','start','distance','stop']);
 expect(f.packets().every(p=>p.runId==='cycling:same-id'&&p.measurementGeneration===4)).toBe(true);
 expect(f.native.start).not.toHaveBeenCalled();expect(f.native.stop).not.toHaveBeenCalled();expect(f.native.updateClock).not.toHaveBeenCalled();
});
test('all nested snapshot identifiers are namespaced without mutating the raw packet',async()=>{
 const f=fixture(),bridge=f.adapter.forRun('same-id',4);
 const packet={runId:'same-id',paceSchedule:{runId:'same-id',configKey:'v1:60'},notices:[{id:'same-id:pace:1',message:'本文',data:{runId:'same-id',pacePeriodicSnapshot:{runId:'same-id'}}}]};
 const before=JSON.stringify(packet);await bridge.notifyBatch!(before);
 expect(f.packets()[0]).toMatchObject({runId:'cycling:same-id',paceSchedule:{runId:'cycling:same-id',configKey:'v1:60'},
  notices:[{id:'cycling:same-id:pace:1',message:'本文',data:{runId:'cycling:same-id',pacePeriodicSnapshot:{runId:'cycling:same-id'}}}]});
 expect(JSON.stringify(packet)).toBe(before);bridge.pacePeriodicState!('same-id','v1:60');
 expect(f.native.pacePeriodicState).toHaveBeenCalledWith('cycling:same-id','v1:60');
 expect(bridge.finishGoalCues!('same-id')).toBe(true);expect(f.native.finishActivityGoalCues).toHaveBeenCalledWith('cycling:same-id',4);
});
test('another sport and a newer generation reject stale controls and packets',async()=>{
 const f=fixture(),bridge=f.adapter.forRun('same-id',4),owner=f.getOwner();
 f.setOwner({...owner,generation:5,binding:{...owner.binding!,generation:5}});
 await expect(bridge.notifyBatch!(JSON.stringify({runId:'same-id',notices:[]}))).rejects.toThrow('GENERATION');
 f.setOwner({...owner,binding:{...owner.binding!,purpose:'running',databaseKey:'runjourney.sqlite'}});
 bridge.stop();await f.adapter.flush();expect(f.notifyBatch).not.toHaveBeenCalled();expect(f.report).toHaveBeenCalled();
});
test('terminal packets retain generation after owner ACK and preview is bounded to idle',async()=>{
 const f=fixture(),bridge=f.adapter.forRun('same-id',4);
 f.setOwner({version:1,generation:4,leases:{},binding:null});
 await bridge.notifyBatch!(JSON.stringify({runId:'same-id',ended:true,notices:[]}));
 expect(f.packets()[0].measurementGeneration).toBe(4);expect(f.packets()[0].cyclingEnd).toBe(true);
 bridge.test('試聴');await f.adapter.flush();expect(f.packets()[1].runId).toMatch(/^preview-cues-cycling-/);
 expect(f.packets()[1].previewLeaseMs).toBe(30000);expect(f.native.test).not.toHaveBeenCalled();
});
test('an old terminal cannot cancel idle preview after a newer generation has ended',async()=>{
 const f=fixture(),old=f.adapter.forRun('same-id',4);
 f.setOwner({version:1,generation:5,leases:{},binding:null});
 old.test('試聴');await f.adapter.flush();const before=f.notifyBatch.mock.calls.length;
 await expect(old.notifyBatch!(JSON.stringify({runId:'same-id',ended:true,notices:[]}))).rejects.toThrow('GENERATION');
 expect(f.notifyBatch).toHaveBeenCalledTimes(before);
});
test('failed delivery is retriable and old Native builds fail closed',async()=>{
 const f=fixture(),bridge=f.adapter.forRun('same-id',4),packet=JSON.stringify({runId:'same-id',notices:[]});
 f.notifyBatch.mockImplementationOnce(()=>{throw Error('bridge');});
 await expect(bridge.notifyBatch!(packet)).rejects.toThrow('bridge');await bridge.notifyBatch!(packet);expect(f.notifyBatch).toHaveBeenCalledTimes(2);
 expect(()=>createActivityAnnouncer('cycling',{...f.native,activityVoiceVersion:undefined},async()=>f.getOwner()).forRun('same-id',4)).toThrow('UNSUPPORTED');
});
test('debug logs and legacy baseline cannot read another activity as this run',async()=>{
 const f=fixture(),bridge=f.adapter.forRun('same-id',4);
 f.native.voiceLog=jest.fn(async()=>JSON.stringify([{data:{runId:'same-id'}},{data:{runId:'cycling:same-id'}}]));
 f.native.paceAnnouncementBaseline=()=>JSON.stringify({runId:'same-id',meters:10});
 expect(JSON.parse(await bridge.voiceLog!(10))).toEqual([{data:{runId:'cycling:same-id'}}]);
 expect(bridge.paceAnnouncementBaseline!()).toBe('null');
 f.native.paceAnnouncementBaseline=()=>JSON.stringify({runId:'cycling:same-id',meters:20});
 expect(JSON.parse(bridge.paceAnnouncementBaseline!())).toEqual({runId:'same-id',meters:20});
});
