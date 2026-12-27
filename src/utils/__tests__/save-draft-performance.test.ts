import { DatabaseSync } from 'node:sqlite';
import { canonical, SqliteStore, type SqlConnection } from '@/repositories/sqlite-store';
import { createSaveDraftProfiler, type SavePerformanceRow } from '@/repositories/save-draft-performance';
import { RUNNING_PROFILE, CYCLING_PROFILE } from '@/domain/measurement-profile';
import type { ActiveRun } from '@/types/run';

const seed = (): ActiveRun => ({ id: 'synthetic-performance', startedAt: new Date(1000).toISOString(), createdAt: '', updatedAt: '',
  points: [0,1,2].map(i => ({ timestamp: 1000+i*5000, latitude: 35+i*15/111195, longitude:139, accuracy:5 })),
  events: [], distanceMeters: 30, features: {autoStop:false,break:true}, diagnostics: {processed:3,counts:{GPS_OBS_COUNT:3},entries:[]} });
function fixture(enabled: boolean, profile = RUNNING_PROFILE) {
  const native = new DatabaseSync(':memory:'), sql: string[] = [], rows: SavePerformanceRow[] = [];
  let clock=0, fail='', contextFailure=false;
  const db: SqlConnection = {
    execAsync: async text => {clock++;sql.push(text);if(fail&&text.includes(fail))throw Error('synthetic SQL failure');native.exec(text);},
    runAsync: async(text,...args)=>{clock++;sql.push(text);if(fail&&text.includes(fail))throw Error('synthetic SQL failure');return native.prepare(text).run(...args);},
    getAllAsync: async<T,>(text:string,...args:(string|number|null)[])=>{clock++;sql.push(text);return native.prepare(text).all(...args) as T[];},
  };
  const profiler=enabled?createSaveDraftProfiler({now:()=>clock,wallNow:()=>100000,intervalMs:0,
    context:()=>{if(contextFailure)throw Error('telemetry failure');return {pendingReceipts:2,batchReceipts:2,rawGpsPoints:7};},emit:(_id,row)=>rows.push(row)}):undefined;
  const store=new SqliteStore(db,profile.distance,profile.pace,profiler);
  return {store,native,sql,rows,setFail:(value:string)=>{fail=value;},failContext:()=>{contextFailure=true;}};
}

test.each([RUNNING_PROFILE,CYCLING_PROFILE])('%s profiling preserves SQL sequence and full saved snapshot', async profile=>{
  const off=fixture(false,profile),on=fixture(true,profile);const run=seed();const original=canonical(run);
  try{
    await off.store.saveDraft(run);await on.store.saveDraft(run);
    expect(on.sql).toEqual(off.sql);expect(canonical(await on.store.snapshot())).toBe(canonical(await off.store.snapshot()));
    expect(canonical(run)).toBe(original);expect(on.rows).toHaveLength(1);
    const row=on.rows[0];expect(row.outcome).toBe(0);expect(row.totalMs).toBeCloseTo(row.phaseSumMs+row.unattributedMs,6);
    expect(row.details.sqlControlMsCalls).toBeGreaterThanOrEqual(4);
    expect(row.phases.queue).toBeGreaterThanOrEqual(0);expect(row.phases.recalculate).toBeGreaterThanOrEqual(0);
    expect(row.phases.diagnostics_write).toBeGreaterThanOrEqual(0);expect(row.details.hashMs).toBeGreaterThanOrEqual(0);
    expect(row.context.rawGpsPoints).toBe(7);expect(JSON.stringify(row)).not.toMatch(/latitude|longitude|synthetic-performance|SELECT|INSERT/);
  }finally{off.native.close();on.native.close();}
});

test('SQL failure and diagnostics best-effort failure retain their existing contracts',async()=>{
  const f=fixture(true);
  try{
    f.setFail('INSERT INTO gps_points');await expect(f.store.saveDraft(seed())).rejects.toThrow('synthetic SQL failure');
    expect(f.rows[0].outcome).toBe(1);expect(f.rows[0].phases.rollback).toBeGreaterThanOrEqual(0);
    f.setFail('INSERT INTO run_diagnostics');await f.store.saveDraft(seed());
    expect(f.rows[1].outcome).toBe(2);expect(f.store.diagnosticWarning).toContain('Diagnostics');
    f.setFail('');expect((await f.store.getDraft())?.points).toHaveLength(3);
    f.failContext();await expect(f.store.saveDraft(seed())).resolves.toBeUndefined();
  }finally{f.native.close();}
});

test('monotonic sampling is bounded; wall-clock jumps do not change durations or sampling',()=>{
  let mono=0,wall=100000;const rows:SavePerformanceRow[]=[];
  const profiler=createSaveDraftProfiler({now:()=>mono,wallNow:()=>wall,emit:(_id,r)=>rows.push(r)}),r=seed();
  const first=profiler.start(r)!;mono=10;wall=-500000;first.phase('queue');mono=30;profiler.finish(r,first,false);
  expect(rows[0].totalMs).toBe(30);expect(rows[0].phases.queue).toBe(20);
  mono=9999;expect(profiler.start(r)).toBeUndefined();mono=10000;
  const next=profiler.start(r)!;mono=10010;profiler.finish(r,next,false);expect(rows[1].skipped).toBe(1);
});

test('broken diagnostic clock and emitter never replace application results',()=>{
  let bad=false;const rows:SavePerformanceRow[]=[];
  const profiler=createSaveDraftProfiler({now:()=>{if(bad)throw Error('clock');return 0;},wallNow:()=>1000,emit:(_id,r)=>{rows.push(r);throw Error('log');}});
  const run=seed(),trace=profiler.start(run)!;bad=true;
  expect(trace.sync('hashMs',()=>17)).toBe(17);expect(()=>profiler.finish(run,trace,false)).not.toThrow();
  expect(rows[0].details.clockFaults).toBeGreaterThan(0);
});
