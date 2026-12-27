// PC-only entry: code under src/test is not imported by any app route/bundle.
const {spawnSync}=require('node:child_process');
const path=require('node:path');
const [seed='49',report,minutes='95']=process.argv.slice(2);
if(!/^\d+$/.test(seed))throw Error('Usage: npm run simulate:gps -- SEED [NEW-private-report.json] [MINUTES:95..180]');
if(!/^\d+$/.test(minutes)||Number(minutes)<95||Number(minutes)>180)throw Error('Simulation minutes must be 95..180');
const testFile=Number(minutes)>95?'gps-simulator-contract.test.ts':'gps-simulator.test.ts';
const r=spawnSync(process.execPath,[require.resolve('jest/bin/jest'),'--runInBand','--runTestsByPath',`src/utils/__tests__/${testFile}`],{cwd:path.resolve(__dirname,'..'),stdio:'inherit',env:{...process.env,RUNJOURNEY_SIM_SEED:seed,RUNJOURNEY_SIM_MINUTES:minutes,...(report?{RUNJOURNEY_SIM_REPORT:path.resolve(report)}:{})}});
process.exitCode=r.status??1;
