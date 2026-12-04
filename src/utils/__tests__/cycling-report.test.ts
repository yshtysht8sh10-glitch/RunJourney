import { formatAnnouncement, DEFAULT_VOICE_ITEMS } from '@/utils/voice-format';
import { analyzePace } from '@/utils/pace-analysis';
import { CYCLING_PROFILE } from '@/domain/measurement-profile';
const items={...DEFAULT_VOICE_ITEMS,speed:CYCLING_PROFILE.voice.defaultSpeed};
test('shared report preserves Cycling distance/time/average speed defaults',()=>{
 const message=formatAnnouncement(300000,2400,analyzePace(0,300000,2400),items,CYCLING_PROFILE.voice.speedBasis);
 expect(message).toContain('5分');expect(message).toContain('平均時速28.8');
 expect(message).not.toMatch(/ペース|貯金|遅れ|マラソン/);
});
test('Cycling speed uses total active time while explicit lap items retain the latest interval',()=>{
 const lap=analyzePace(300000,600000,1000);
 const message=formatAnnouncement(600000,4000,lap,{...items,lapDistance:true},'total');
 expect(message).toContain('平均時速24.0');expect(message).toContain('直近5分間');
 const running=formatAnnouncement(600000,4000,lap,{...items,lapDistance:true});
 expect(running).toContain('時速12.0');expect(running).not.toContain('平均時速');
});
test('known cumulative speed survives an empty latest lap without fabricating lap values',()=>{
 const message=formatAnnouncement(600000,4000,analyzePace(300000,600000,0),items,'total');
 expect(message).toContain('平均時速24.0');expect(message).not.toMatch(/NaN|Infinity/);
});
