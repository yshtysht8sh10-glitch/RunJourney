import { createActivityVoice, type ActivityVoiceDependencies } from '@/services/activity-voice';
import { RunRepository } from '@/repositories/run-repository';
import { ClockSettingsRepository } from '@/repositories/clock-settings';
import { GoalWarningSettingsRepository } from '@/repositories/goal-warning-settings';
import { GoalCueSettings } from '@/repositories/goal-cue-settings';
import { GoalCues } from '@/services/goal-cues';
import { AdaptiveAudio } from '@/services/adaptive-audio';
import { DEFAULT_VOICE_ITEMS } from '@/utils/voice-format';
import { CYCLING_PROFILE } from '@/domain/measurement-profile';
import type { ActiveRun } from '@/types/run';

function fixture(options:Partial<ActivityVoiceDependencies>={}) {
  const saved = new Map<string, string>(); let fail = false;
  const dependencies: ActivityVoiceDependencies = {
    repository: RunRepository, clockSettings: ClockSettingsRepository, warningSettings: GoalWarningSettingsRepository,
    cueSettings: GoalCueSettings, cues: GoalCues, audio: AdaptiveAudio,
    storage: { async getItem(key) { return saved.get(key) ?? null; },
      async setItem(key, value) { if (fail) throw Error('disk'); saved.set(key, value); } }, ...options,
  };
  return { voice: createActivityVoice(dependencies), reopen: () => createActivityVoice(dependencies), saved, fail: () => { fail = true; } };
}

test('coordinators read/write only their fixed voice settings store across recreation and failure', async () => {
  const a = fixture(), b = fixture(), items = { ...DEFAULT_VOICE_ITEMS, speed: true };
  await a.voice.setItems(items);
  expect(await a.reopen().items()).toEqual(items);
  expect(await b.voice.items()).toEqual(DEFAULT_VOICE_ITEMS);
  expect(b.saved.size).toBe(0);
  a.fail(); await expect(a.voice.setItems(DEFAULT_VOICE_ITEMS)).rejects.toThrow('disk');
  expect(await a.voice.items()).toEqual(items);
  expect(await b.voice.enabled()).toBe(false);
});

test('injected bridge receives Cycling-policy lap and saved finish metrics from the same coordinator',async()=>{
 const start=1800000000000,now=jest.spyOn(Date,'now').mockReturnValue(start+300000);
 const notifyBatch=jest.fn(),bridge={notifyBatch,start:jest.fn(),updateClock:jest.fn(),transition:jest.fn(),
  updateDistance:jest.fn(),updateAnnouncement:jest.fn(),test:jest.fn(),stop:jest.fn(),
  diagnostics:()=>({running:false,transitionRun:'',transitionIndex:0,ttsStatus:'READY',ttsStartedAt:0})};
 const f=fixture({distancePolicy:CYCLING_PROFILE.distance,defaultItems:{...DEFAULT_VOICE_ITEMS,speed:true},
  announcer:()=>bridge,
  cues:{...GoalCues,update:jest.fn(async()=>{}),stop:jest.fn()}});
 try{
  f.saved.set('@runjourney/voice-announcement/v1','on');
  const run:ActiveRun={id:'synthetic-cycle',startedAt:new Date(start).toISOString(),createdAt:'',updatedAt:'',distanceMeters:6060,
   points:Array.from({length:61},(_,i)=>({timestamp:start+i*5000,latitude:35+i*101/111195,longitude:139,accuracy:5,speed:20.2}))};
  await f.voice.updateRun(run);
  const laps=notifyBatch.mock.calls.flatMap(([text])=>JSON.parse(text).notices).filter(n=>n.type==='FIVE_MINUTES');
  expect(laps).toHaveLength(1);expect(laps[0].data.timeLapDistanceMeters).toBeCloseTo(6060,0);
  expect(await f.voice.items()).toMatchObject({speed:true});
  await f.voice.finished({...run,endedAt:new Date(start+300000).toISOString()});
  const finished=notifyBatch.mock.calls.flatMap(([text])=>JSON.parse(text).notices).find(n=>n.type==='RUN_GOAL_FINISHED');
  expect(finished.data.distanceMeters).toBeCloseTo(6060,0);expect(finished.data.completedKilometerLaps).toBe(6);
 }finally{now.mockRestore();}
});

const deliveryRun=(id:string,start:number):ActiveRun=>({id,startedAt:new Date(start).toISOString(),createdAt:'',updatedAt:'',distanceMeters:6060,
 points:Array.from({length:61},(_,i)=>({timestamp:start+i*5000,latitude:35+i*101/111195,longitude:139,accuracy:5,speed:20.2}))});
function retryFixture(){
 let fail=true;
 const notifyBatch=jest.fn((text:string)=>{if(fail&&JSON.parse(text).notices.some((n:{type:string})=>n.type==='FIVE_MINUTES')){fail=false;throw Error('synthetic body delivery');}});
 const bridge={notifyBatch,start:jest.fn(),stop:jest.fn(),updateClock:jest.fn(),updateDistance:jest.fn(),transition:jest.fn(),updateAnnouncement:jest.fn(),test:jest.fn(),
  diagnostics:()=>({running:false,transitionRun:'',transitionIndex:0,ttsStatus:'READY',ttsStartedAt:0})};
 const f=fixture({distancePolicy:CYCLING_PROFILE.distance,announcer:()=>bridge,
  cues:{...GoalCues,update:jest.fn(async()=>{}),stop:jest.fn()},audio:{...AdaptiveAudio,stop:jest.fn()}});
 f.saved.set('@runjourney/voice-announcement/v1','on');
 return {...f,five:()=>notifyBatch.mock.calls.flatMap(([text])=>JSON.parse(text).notices).filter(n=>n.type==='FIVE_MINUTES')};
}
test('failed body delivery retries original ID, values and expiry, then suppresses duplicates',async()=>{
 const start=1800003000000,clock=jest.spyOn(Date,'now').mockReturnValue(start+300000),f=retryFixture();
 try{
  const run=deliveryRun('frozen-body',start);await f.voice.updateRun(run);const original=f.five()[0];
  clock.mockReturnValue(start+301000);
  const later={...run,distanceMeters:6080.2,points:[...run.points,{timestamp:start+301000,latitude:35+6080.2/111195,longitude:139,accuracy:5,speed:20.2}]};
  await f.voice.updateRun(later);expect(f.five()).toHaveLength(2);
  expect(f.five()[1]).toEqual({...original,dispatchedAt:start+301000});
  clock.mockReturnValue(start+302000);await f.voice.updateRun(later);expect(f.five()).toHaveLength(2);
 }finally{clock.mockRestore();}
});
test.each(['expiry','stop','off'] as const)('failed body is not revived after %s',async reason=>{
 const start=1800004000000,clock=jest.spyOn(Date,'now').mockReturnValue(start+300000),f=retryFixture(),run=deliveryRun('cancel-'+reason,start);
 try{
  await f.voice.updateRun(run);
  if(reason==='stop')f.voice.stop(run.id);
  if(reason==='off')await f.voice.setEnabled(false,run);
  clock.mockReturnValue(start+(reason==='expiry'?330000:301000));await f.voice.updateRun(run);
  expect(f.five()).toHaveLength(1);
 }finally{clock.mockRestore();}
});
