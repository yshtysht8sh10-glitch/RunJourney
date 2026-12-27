// Local-only aggregate/CSV export. Never forwards source logs or raw coordinates.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const [input,out]=process.argv.slice(2);
if(!input||!out||fs.existsSync(out)||fs.statSync(input).size>64*1024*1024)throw Error('Usage: analyze-save-performance.cjs INPUT-log NEW-output-directory (max64MiB)');
const text=fs.readFileSync(input,'utf8').trim();
let parsed;try{parsed=JSON.parse(text);}catch{parsed=text.split(/\r?\n/).filter(Boolean).map(line=>JSON.parse(line.includes('\t')?line.slice(line.indexOf('\t')+1):line));}
const entries=Array.isArray(parsed)?parsed:parsed.entries??[];
const scalar=['activityCode','sequence','clockOriginWallAt','wallAt','monoAt','totalMs','phaseSumMs','unattributedMs','outcome','skipped','gpsPoints','events','elapsedMs','acceptedGpsTotal','acceptedGpsTotalKnown'];
const sections={phases:['setup','queue','initialize','begin','transaction_body','header','recalculate','gps_verify','gps_match','gps_order','events','metadata','operations','header_update','commit','rollback','diagnostics_prepare','diagnostics_write'],
 details:['canonicalMs','hashMs','sqlReadMs','sqlWriteMs','sqlControlMs','sqlReadMsCalls','sqlWriteMsCalls','sqlControlMsCalls','clockFaults'],context:['pendingReceipts','unappliedReceipts','batchReceipts','rawGpsPoints']};
const rows=[];
for(const e of entries){const p=e.performance??e.data?.performance;if(e.type!=='SAVE_DRAFT_PERFORMANCE'||p?.schema!==1)continue;
 const row={run:crypto.createHash('sha256').update(String(e.runId??e.data?.runId??'unknown')).digest('hex').slice(0,16)};
 for(const k of scalar)if(Number.isFinite(p[k])&&p[k]>=0)row[k]=p[k];
 for(const [section,keys]of Object.entries(sections))for(const k of keys)if(Number.isFinite(p[section]?.[k])&&p[section][k]>=0)row[section+'.'+k]=p[section][k];
 if(Number.isFinite(row.totalMs))rows.push(row);
}
function stats(a){if(!a.length)return null;a=[...a].sort((x,y)=>x-y);return {n:a.length,median:a.length%2?a[(a.length-1)/2]:(a[a.length/2-1]+a[a.length/2])/2,p95:a[Math.ceil(a.length*.95)-1],max:a[a.length-1]};}
function correlation(pairs){if(pairs.length<2)return null;const mean=i=>pairs.reduce((s,p)=>s+p[i],0)/pairs.length,x=mean(0),y=mean(1);let xy=0,xx=0,yy=0;for(const[a,b]of pairs){xy+=(a-x)*(b-y);xx+=(a-x)**2;yy+=(b-y)**2;}return xx&&yy?xy/Math.sqrt(xx*yy):null;}
const valid=rows.filter(r=>!r['details.clockFaults']&&r.outcome===0);
const columns=['run',...scalar,...Object.entries(sections).flatMap(([s,keys])=>keys.map(k=>s+'.'+k))];
const report={schema:1,sampledRecords:rows.length,validSuccessfulRecords:valid.length,skippedBetweenSamples:rows.reduce((n,r)=>n+(r.skipped??0),0),
 metrics:Object.fromEntries(columns.filter(k=>k!=='run').map(k=>[k,stats(valid.map(r=>r[k]).filter(Number.isFinite))])),
 gpsCountTotalCorrelation:correlation(valid.filter(r=>Number.isFinite(r.gpsPoints)).map(r=>[r.gpsPoints,r.totalMs])),
 limitations:['Sampled wall elapsed durations, not CPU time. Correlation does not establish causation.','Phase durations are additive. SQL/canonical/hash details overlap their containing phases; do not add twice.','SQLite-internal lock/fsync/native dispatch breakdown is not measured. Missing fields are unmeasured, not zero.','Clock origins distinguish JS lifetimes. Context counters are observed at measurement end, not guaranteed snapshot provenance.']};
fs.mkdirSync(out);fs.writeFileSync(path.join(out,'summary.json'),JSON.stringify(report,null,2),{flag:'wx'});
fs.writeFileSync(path.join(out,'series.csv'),[columns.join(','),...rows.map(r=>columns.map(k=>r[k]??'').join(','))].join('\n'),{flag:'wx'});
console.log(JSON.stringify({sampledRecords:rows.length,validSuccessfulRecords:valid.length}));
