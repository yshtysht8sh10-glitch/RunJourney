import {createFinishClock,FinishClock} from '@/services/finish-clock';
import native from '../../../modules/run-announcer';
jest.mock('../../../modules/run-announcer',()=>({__esModule:true,default:{finishClock:jest.fn(),
 addListener:jest.fn(()=>({remove:jest.fn()}))}}));
afterEach(()=>{FinishClock.stop();jest.useRealTimers();jest.clearAllMocks();});

test('inactive scoped clock cannot disable the active Running clock',async()=>{
 jest.useFakeTimers();const cycle=createFinishClock(true),pulse=jest.fn(async()=>{});
 FinishClock.start(pulse);const calls=jest.mocked(native.finishClock!).mock.calls.length;
 cycle.stop();expect(jest.mocked(native.finishClock!).mock.calls.length).toBe(calls);
 expect(()=>cycle.start(async()=>{})).toThrow('別用途');
 await jest.advanceTimersByTimeAsync(1000);expect(pulse).toHaveBeenCalledTimes(1);
 FinishClock.stop();cycle.start(async()=>{});cycle.stop();
});

test('inactive Running stop cannot disable a scoped active clock',async()=>{
 jest.useFakeTimers();const cycle=createFinishClock(true),pulse=jest.fn(async()=>{});
 cycle.start(pulse);const calls=jest.mocked(native.finishClock!).mock.calls.length;
 FinishClock.stop();expect(jest.mocked(native.finishClock!).mock.calls.length).toBe(calls);
 expect(()=>FinishClock.start(async()=>{})).toThrow('別用途');
 await jest.advanceTimersByTimeAsync(1000);expect(pulse).toHaveBeenCalledTimes(1);cycle.stop();
});


test('new Native clock receives the fixed purpose while old binaries retain their fallback',()=>{
 jest.useFakeTimers();native.activityFinishClock=jest.fn();
 try {
  const cycle=createFinishClock(true);cycle.start(async()=>{});FinishClock.stop();cycle.stop();
  FinishClock.start(async()=>{});FinishClock.stop();
  expect(jest.mocked(native.activityFinishClock).mock.calls).toEqual([[true,'cycling'],[false,'cycling'],[false,'running'],[true,'running'],[false,'running']]);
  expect(native.finishClock).not.toHaveBeenCalled();
 }finally{delete native.activityFinishClock;}
});
