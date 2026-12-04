import {createActivityVoice,type ActivityVoiceDependencies} from '@/services/activity-voice';
import {CYCLING_PROFILE} from '@/domain/measurement-profile';
import type {ActiveRun} from '@/types/run';

test.each([false,true])('OFF during observation I/O fences pending work (retry=%s)',async(retryDelivery)=>{
 const start=1800040000000,clock=jest.spyOn(Date,'now').mockReturnValue(start+300000);
 const run:ActiveRun={id:'review-cancel-race',startedAt:new Date(start).toISOString(),createdAt:'',updatedAt:'',distanceMeters:1200,
  points:Array.from({length:61},(_,i)=>({timestamp:start+i*5000,latitude:35+i*20/111195,longitude:139,accuracy:5,speed:4}))};
 let enabled=true,failed=false;
 const notifyBatch=jest.fn((text:string)=>{if(JSON.parse(text).notices.some((n:{type:string})=>n.type==='FIVE_MINUTES')&&!failed){failed=true;throw Error('review initial delivery');}});
 const bridge={notifyBatch,start:jest.fn(),stop:jest.fn(),test:jest.fn(),updateClock:jest.fn(),updateDistance:jest.fn(),transition:jest.fn(),updateAnnouncement:jest.fn()};
 const observations=jest.fn(async()=>[]);
 const deps={distancePolicy:CYCLING_PROFILE.distance,announcer:()=>bridge,repository:{getRecentObservations:observations,getActiveRun:async()=>run},
  storage:{getItem:async()=>enabled?'on':'off',setItem:async(_key:string,value:string)=>{enabled=value==='on';}},clockSettings:{get:async()=>({enabled:false,minutes:10})},
  cues:{update:async()=>{},stop:()=>{}},audio:{stop:()=>{}}};
 const voice=createActivityVoice(deps as unknown as ActivityVoiceDependencies),warn=jest.spyOn(console,'warn').mockImplementation(()=>{});
 try{
  if(retryDelivery){await voice.updateRun(run);expect(failed).toBe(true);}
  let release!:()=>void,entered!:()=>void;const enteredWait=new Promise<void>(r=>{entered=r;}),gate=new Promise<void>(r=>{release=r;});
  observations.mockImplementationOnce(async()=>{entered();await gate;return[];});
  const retry=voice.updateRun(run);await enteredWait;
  await voice.setEnabled(false,run);expect(enabled).toBe(false);
  release();await retry;
  const five=notifyBatch.mock.calls.flatMap(([text])=>JSON.parse(text).notices).filter(n=>n.type==='FIVE_MINUTES');
  // Only the failed initial attempt remains; OFF fences the pending work.
  expect(five).toHaveLength(retryDelivery?1:0);
 }finally{warn.mockRestore();clock.mockRestore();}
});


