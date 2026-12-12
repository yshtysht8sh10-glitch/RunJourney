import {createDiagnosticClock} from '@/services/diagnostic-clock';
type Native=typeof import('../../../modules/run-announcer').default;
test('only native pulses execute checks; stop removes its listener and uses its own ticket',async()=>{
 let pulse:()=>void=()=>{},active='preview';const remove=jest.fn(),check=jest.fn(async()=>{});
 const calls:unknown[][]=[];
 const native={addListener:(_event:string,listener:()=>void)=>{pulse=listener;return {remove};},activityDiagnosticClock:(action:string,kind:string,value:string)=>{calls.push([action,kind,value]);if(action==='start')return 'ticket';if(active==='preview')active='';return '';}} as unknown as Native;
 const clock=createDiagnosticClock('cycling',()=>native);clock.start(check,30000);expect(check).not.toHaveBeenCalled();pulse();await Promise.resolve();await Promise.resolve();
 expect(check).toHaveBeenCalledTimes(1);active='real-run';clock.stop();pulse();expect(check).toHaveBeenCalledTimes(1);expect(active).toBe('real-run');expect(remove).toHaveBeenCalled();
 expect(calls).toEqual([['start','cycling','30000'],['stop','cycling','ticket']]);
});
test('old Native and failed start ACK cannot masquerade as a working clock',()=>{
 const clock=createDiagnosticClock('cycling',()=>({}) as Native);expect(()=>clock.start(async()=>{})).toThrow('更新済み');
 const remove=jest.fn(),native={addListener:()=>({remove}),activityDiagnosticClock:()=>''} as unknown as Native;
 expect(()=>createDiagnosticClock('cycling',()=>native).start(async()=>{})).toThrow('ACK');expect(remove).toHaveBeenCalled();
});
