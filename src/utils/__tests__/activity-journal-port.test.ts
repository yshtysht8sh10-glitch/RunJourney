import {createActivityJournalPort} from '@/services/activity-journal-port';
import {createDetectorJournal,createDetectorJournalReader} from '@/services/detector-journal';
import {CYCLING_PROFILE} from '@/domain/measurement-profile';
type Bridge=typeof import('../../../modules/run-announcer').default;
function fixture(){
 const api={activityJournalVersion:()=>1,activityJournalOpen:jest.fn(async()=>'capture-c'),activityJournalOffer:jest.fn(()=>true),activityJournalStop:jest.fn(),activityJournalStats:jest.fn(()=>'{}'),activityJournalRead:jest.fn(async()=>'{"records":[],"done":true,"authenticatedRecords":0,"storageComplete":false}'),
 detectorJournalOpen:jest.fn(()=>{throw Error('Running fallback');}),detectorJournalOffer:jest.fn(()=>{throw Error('Running fallback');})};
 return {api,port:createActivityJournalPort('cycling',()=>api as unknown as Bridge)};
}
test('recorder open/offer/cleanup and reader requests retain the fixed purpose and capture token',async()=>{
 const {api,port}=fixture(),recorder=createDetectorJournal(()=>port.native,()=>port.available());
 await recorder.arm();expect(recorder.status).toBe('ARMED');expect(api.activityJournalOpen).toHaveBeenCalledWith('cycling');
 recorder.begin({id:'cycle-run',startedAt:new Date(0).toISOString(),points:[],distanceMeters:0,createdAt:'',updatedAt:''});
 expect(api.activityJournalOffer).toHaveBeenCalledWith('cycling','capture-c',expect.any(String));
 recorder.stop();expect(api.activityJournalStop).toHaveBeenCalledWith('cycling','capture-c');
 await port.native.detectorJournalList();await port.native.detectorJournalRead('own-id',128);
 const replay=createDetectorJournalReader(()=>port.native,CYCLING_PROFILE.distance);await replay('own-id');
 expect(api.activityJournalRead.mock.calls).toEqual(expect.arrayContaining([['list','cycling','',0],['read','cycling','own-id',128],['openReader','cycling','own-id',0]]));
 expect(api.detectorJournalOpen).not.toHaveBeenCalled();expect(api.detectorJournalOffer).not.toHaveBeenCalled();
});
test('old or incomplete Native builds cannot arm or fall back to Running',async()=>{
 const api={detectorJournalOpen:jest.fn(),activityJournalVersion:()=>1};
 const port=createActivityJournalPort('cycling',()=>api as unknown as Bridge),recorder=createDetectorJournal(()=>port.native,()=>port.available());
 expect(port.available()).toBe(false);await recorder.arm();expect(recorder.status).toBe('OFF');
 await expect(port.native.detectorJournalOpen()).rejects.toThrow('未対応');expect(api.detectorJournalOpen).not.toHaveBeenCalled();
});
