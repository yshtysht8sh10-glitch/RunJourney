import {createRestoreMaintenance} from '@/services/restore-maintenance';
import type {SqliteStore} from '@/repositories/sqlite-store';
function fixture(){
 let draft:Awaited<ReturnType<SqliteStore['getDraft']>>=null;
 const command=jest.fn(async(action:string,_payload:string)=>action==='begin'?JSON.stringify({token:'ticket'}):JSON.stringify({completed:true}));
 const idle=jest.fn(async()=>{}),store={getDraft:jest.fn(async()=>draft)} as unknown as SqliteStore;
 return {command,idle,store,guard:createRestoreMaintenance(()=>({measurementMaintenance:command}),idle),setDraft:(value:typeof draft)=>{draft=value;}};
}
test('restore binds the ACKed draft before completion and never reads speculative incoming values',async()=>{
 const f=fixture();await f.guard(f.store,async()=>{expect(f.command.mock.calls.map(c=>c[0])).toEqual(['begin']);f.setDraft({id:'restored',startedAt:new Date(1000).toISOString(),points:[],distanceMeters:0,createdAt:'',updatedAt:''});return 7;});
 expect(JSON.parse(f.command.mock.calls[1][1])).toEqual({token:'ticket',draft:{id:'restored',startedAt:1000,ended:false}});
});
test('no API fallback, no SQL when owner/gate refuses, no invented success',async()=>{
 const f=fixture(),operation=jest.fn(async()=>1);
 await expect(createRestoreMaintenance(()=>({}),f.idle)(f.store,operation)).rejects.toThrow('未対応');
 f.command.mockRejectedValueOnce(Error('OWNERSHIP_BUSY'));await expect(f.guard(f.store,operation)).rejects.toThrow('計測中');expect(operation).not.toHaveBeenCalled();expect(f.idle).not.toHaveBeenCalled();
});
test.each(['inspect','write','draftRead','complete'] as const)('uncertain %s leaves the gate retained, never finally-unlocks',async where=>{
 const f=fixture(),operation=jest.fn(async()=>3);
 if(where==='inspect')f.idle.mockRejectedValueOnce(Error('inspection'));
 if(where==='write')operation.mockRejectedValueOnce(Error('commit ACK lost'));
 if(where==='draftRead') (f.store.getDraft as jest.Mock).mockResolvedValueOnce(null).mockRejectedValueOnce(Error('read ACK lost'));
 if(where==='complete')f.command.mockImplementation(async(action:string)=>{if(action==='complete')throw Error('owner ACK lost');return JSON.stringify({token:'ticket'});});
 await expect(f.guard(f.store,operation)).rejects.toThrow('保護停止');
 expect(f.command.mock.calls.map(c=>c[0])).toEqual(where==='complete'?['begin','complete']:['begin']);
});
test('unowned existing draft refuses replacement without dispatching SQL',async()=>{
 const f=fixture(),operation=jest.fn(async()=>3);f.setDraft({id:'original',startedAt:new Date(1).toISOString(),points:[],distanceMeters:0,createdAt:'',updatedAt:''});
 await expect(f.guard(f.store,operation)).rejects.toThrow('保護停止');expect(operation).not.toHaveBeenCalled();expect(f.command).toHaveBeenCalledTimes(1);
});

test('lost begin ACK does not touch SQL or guess that no gate was acquired',async()=>{
 const f=fixture(),operation=jest.fn(async()=>1);f.command.mockResolvedValueOnce('{}');
 await expect(f.guard(f.store,operation)).rejects.toThrow('再起動');expect(operation).not.toHaveBeenCalled();expect(f.command).toHaveBeenCalledTimes(1);
});
