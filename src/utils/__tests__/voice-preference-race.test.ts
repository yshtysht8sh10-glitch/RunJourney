import {createActivityVoice,type ActivityVoiceDependencies} from '@/services/activity-voice';
import {CYCLING_PROFILE} from '@/domain/measurement-profile';
import type {ActiveRun} from '@/types/run';

test('cold preference read cannot overwrite a newer durable OFF setting',async()=>{
 const start=1800050000000,clock=jest.spyOn(Date,'now').mockReturnValue(start+300000);
 const run:ActiveRun={id:'review-preference-race',startedAt:new Date(start).toISOString(),createdAt:'',updatedAt:'',distanceMeters:1200,
  points:Array.from({length:61},(_,i)=>({timestamp:start+i*5000,latitude:35+i*20/111195,longitude:139,accuracy:5,speed:4}))};
 let enabled=true,wait=true,release!:()=>void,entered!:()=>void;
 const gate=new Promise<void>(r=>{release=r;}),enteredWait=new Promise<void>(r=>{entered=r;});
 const notifyBatch=jest.fn(),bridge={notifyBatch,start:jest.fn(),stop:jest.fn(),test:jest.fn(),updateClock:jest.fn(),updateDistance:jest.fn(),transition:jest.fn(),updateAnnouncement:jest.fn()};
 const deps={distancePolicy:CYCLING_PROFILE.distance,announcer:()=>bridge,repository:{getRecentObservations:async()=>[],getActiveRun:async()=>run},
  storage:{getItem:async(key:string)=>{if(key!=='@runjourney/voice-announcement/v1')return null;const value=enabled?'on':'off';if(wait){wait=false;entered();await gate;}return value;},setItem:async(_key:string,value:string)=>{enabled=value==='on';}},clockSettings:{get:async()=>({enabled:false,minutes:10})},
  cues:{update:async()=>{},stop:()=>{}},audio:{stop:()=>{}}};
 const voice=createActivityVoice(deps as unknown as ActivityVoiceDependencies);
 try{
  const initial=voice.updateRun(run);await enteredWait;
  await voice.setEnabled(false,run);expect(enabled).toBe(false);
  release();await initial;
  const five=()=>notifyBatch.mock.calls.flatMap(([text])=>JSON.parse(text).notices).filter(n=>n.type==='FIVE_MINUTES');
  expect(five()).toHaveLength(0);
  await voice.updateRun(run);
  // The next update also observes the committed OFF preference.
  expect(enabled).toBe(false);expect(five()).toHaveLength(0);
 }finally{clock.mockRestore();}
});
