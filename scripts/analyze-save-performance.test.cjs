const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{spawnSync}=require('node:child_process');
test('local performance export supports JSON/NDJSON, safe fields, statistics and non-overwrite',()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'rj-perf-synthetic-'));
 try{
  const entries=[10,20,30,40].map((totalMs,i)=>({type:'SAVE_DRAFT_PERFORMANCE',runId:'synthetic-private-id',latitude:35,
   performance:{schema:1,outcome:0,sequence:i+1,totalMs,gpsPoints:100*(i+1),phases:{queue:1},details:{clockFaults:0},context:{rawGpsPoints:3,secret:7}}}));
  entries.push({type:'SAVE_DRAFT_PERFORMANCE',performance:{schema:1,outcome:1,totalMs:9999}});
  for(const format of ['json','ndjson']){
   const input=path.join(root,format),out=path.join(root,format+'-out');
   fs.writeFileSync(input,format==='json'?JSON.stringify({entries},null,2):entries.map(e=>'123\t'+JSON.stringify(e)).join('\n'));
   const run=()=>spawnSync(process.execPath,[path.join(__dirname,'analyze-save-performance.cjs'),input,out],{encoding:'utf8'});
   const result=run();assert.equal(result.status,0,result.stderr);
   const summary=JSON.parse(fs.readFileSync(path.join(out,'summary.json')));
   assert.equal(summary.sampledRecords,5);assert.equal(summary.validSuccessfulRecords,4);
   assert.deepEqual(summary.metrics.totalMs,{n:4,median:25,p95:40,max:40});assert.equal(summary.gpsCountTotalCorrelation,1);
   const csv=fs.readFileSync(path.join(out,'series.csv'),'utf8');assert.doesNotMatch(csv,/latitude|secret|synthetic-private-id/);
   assert.notEqual(run().status,0);assert.equal(fs.readFileSync(path.join(out,'series.csv'),'utf8'),csv);
  }
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});
