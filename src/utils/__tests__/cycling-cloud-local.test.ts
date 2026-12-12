import {emulatorClient,firebasePagedTransport,firebaseCyclingLocalTransport,productionClient} from '@/sync/firebase';
import {getDocsFromServer,collection} from 'firebase/firestore';
const mockApps:any[]=[];
jest.mock('firebase/app',()=>({getApps:()=>mockApps,initializeApp:(options:object,name:string)=>{const app={options,name};mockApps.push(app);return app;}}));
jest.mock('firebase/auth',()=>({getAuth:(app:object)=>({app,currentUser:{uid:'owner'}}),connectAuthEmulator:jest.fn()}));
jest.mock('firebase/firestore',()=>({getFirestore:(app:object)=>({app}),connectFirestoreEmulator:jest.fn(),collection:jest.fn((...args)=>args),getDocsFromServer:jest.fn(async()=>({docs:[]})),doc:jest.fn(),getDocFromServer:jest.fn(),runTransaction:jest.fn()}));
jest.mock('@/sync/firebase-config',()=>({configuredFirebase:()=>({projectId:'real-config-canary',apiKey:'not-a-key',appId:'canary',authDomain:'canary'})}));
beforeEach(()=>{mockApps.length=0;jest.clearAllMocks();});
test('same shared transport uses physically separate collection roots; Running defaults unchanged',async()=>{
 const client=emulatorClient();
 await firebasePagedTransport(client,'owner').list();
 expect(collection).toHaveBeenLastCalledWith(client.db,'runjourney','owner','pagedRuns');
 await firebaseCyclingLocalTransport(client,'owner').list();
 expect(collection).toHaveBeenLastCalledWith(client.db,'runjourney-cycling','owner','pagedRuns');
 expect(getDocsFromServer).toHaveBeenCalledTimes(2);
});
test('Cycling refuses unregistered or Production clients before any remote operation',()=>{
 expect(()=>firebaseCyclingLocalTransport(productionClient(),'owner')).toThrow('Emulator');
 expect(()=>firebaseCyclingLocalTransport({db:{},auth:{}} as never,'owner')).toThrow('Emulator');
 expect(getDocsFromServer).not.toHaveBeenCalled();
 expect(()=>emulatorClient('remote.example')).toThrow('ローカル');
});

test('a pre-existing app name is not proof of loopback emulator configuration',()=>{
 mockApps.push({name:'runjourney-review-127.0.0.1',options:{projectId:'foreign-canary'}});
 const unverified=emulatorClient();
 expect(()=>firebaseCyclingLocalTransport(unverified,'owner')).toThrow('Emulator');
 expect(getDocsFromServer).not.toHaveBeenCalled();
});
