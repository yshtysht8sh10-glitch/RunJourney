const {test}=require('node:test');
const assert=require('node:assert/strict');
const {open}=require('./sqlite-pc-runtime.cjs');
const {deleteApp}=require('firebase/app');
const {createUserWithEmailAndPassword}=require('firebase/auth');
const {doc,getDocFromServer,deleteDoc,terminate}=require('firebase/firestore');
const {emulatorClient,firebasePagedTransport,firebaseCyclingLocalTransport}=require('../src/sync/firebase.ts');
const {SqlitePagedStore}=require('../src/repositories/paged-store.ts');
const {PagedSyncQueue,openPaged}=require('../src/sync/paged-protocol.ts');
const {demoRuns}=require('../src/web/demo.ts');
const {iteratePages}=require('../src/domain/pages.ts');
test('Cycling local namespace isolates same IDs, durable retry and owner rules without changing either SQLite source',async()=>{
 const client=emulatorClient('127.0.0.1');
 const {user}=await createUserWithEmailAndPassword(client.auth,`f6-${Date.now()}@example.test`,'synthetic-only-password');
 const r=open(':memory:'),c=open(':memory:');
 try{
  const run={...demoRuns()[0],id:'same-id'},cycle={...run,distanceMeters:run.distanceMeters+1000};
  await r.store.complete(run);await c.store.complete(cycle);
  const beforeR=JSON.stringify(await r.store.snapshot()),beforeC=JSON.stringify(await c.store.snapshot());
  const sourceR=new SqlitePagedStore(r.store),sourceC=new SqlitePagedStore(c.store);
  const rr=firebasePagedTransport(client,user.uid),cr=firebaseCyclingLocalTransport(client,user.uid);
  assert.throws(()=>firebaseCyclingLocalTransport({auth:client.auth,db:{}},user.uid),/Emulator/);
  let diskR=null,diskC=null,fail=true;
  const storeR={load:async()=>diskR,save:async v=>{diskR=v;}},storeC={load:async()=>diskC,save:async v=>{diskC=v;}};
  const qr=new PagedSyncQueue(user.uid,storeR,id=>sourceR.source(id),rr);
  await qr.open();await qr.enqueue(run.id);await qr.flush(0,true);
  assert.equal((await cr.list()).length,0);
  const interrupted={...cr,publish:async header=>{if(fail){fail=false;throw Error('synthetic offline');}return cr.publish(header);}};
  let qc=new PagedSyncQueue(user.uid,storeC,id=>sourceC.source(id),interrupted);
  await qc.open();await qc.enqueue(cycle.id);await qc.flush(0,true);
  assert.equal(qc.state[0].status,'retrying');assert.equal(await cr.get(cycle.id),null);
  qc=new PagedSyncQueue(user.uid,storeC,id=>sourceC.source(id),cr);await qc.open();await qc.flush(1,true);
  assert.equal(qc.state.length,0);assert.equal(qr.state.length,0);
  const rh=await rr.list(),ch=await cr.list();assert.equal(rh.length,1);assert.equal(ch.length,1);
  assert.equal(rh[0].id,ch[0].id);assert.notEqual(rh[0].hash,ch[0].hash);
  const decoded=await openPaged(ch[0],user.uid,cr);assert.equal((await decoded.summary()).distanceMeters,(await sourceC.source(cycle.id).summary()).distanceMeters);
  assert.equal((await (await openPaged(rh[0],user.uid,rr)).summary()).distanceMeters,(await sourceR.source(run.id).summary()).distanceMeters);
  let gps=0;for await(const page of iteratePages(decoded,'gps'))gps+=page.items.length;assert.equal(gps,(await sourceC.source(cycle.id).summary()).pointCount);
  assert.equal(await cr.getBlob(rh[0].hash),null);
  await assert.rejects(getDocFromServer(doc(client.db,'runjourney-cycling','other-owner','pagedRuns','same-id')),e=>e.code==='permission-denied');
  await assert.rejects(deleteDoc(doc(client.db,'runjourney-cycling',user.uid,'pagedRuns','same-id')),e=>e.code==='permission-denied');
  assert.equal(JSON.stringify(await r.store.snapshot()),beforeR);assert.equal(JSON.stringify(await c.store.snapshot()),beforeC);
 }finally{r.close();c.close();await terminate(client.db);await deleteApp(client.auth.app);}
});

