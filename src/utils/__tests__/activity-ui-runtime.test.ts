import TrashScreen from '@/screens/running/trash';
import * as environment from '@/components/activity-environment';
import {RUNNING_UI_RUNTIME} from '@/components/activity-runtime';
/// <reference types="node" />
import {DatabaseSync} from 'node:sqlite';
import {createElement,type ComponentType} from 'react';
import {act,create,type ReactTestRenderer} from 'react-test-renderer';
import {Alert,FlatList,Switch,TextInput} from 'react-native';
import {router} from 'expo-router';
import {ActivityRuntimeProvider,activityRoute,type ActivityUiRuntime} from '@/components/activity-runtime';
import {CYCLING_UI_RUNTIME} from '@/services/cycling-ui-runtime';
import History from '@/screens/running/history';
import Settings from '@/screens/running/settings';
import Measure from '@/screens/running/index';
import Detail from '@/screens/running/run-detail';
import MapScreen from '@/screens/running/run-map';
import DataTransfer from '@/screens/running/data-transfer';
import CloudSync from '@/screens/running/cloud-sync';
import Diagnostics from '@/screens/running/diagnostics';
import SensorScreen from '@/screens/running/sensor-diagnostics';
import MarkerScreen from '@/screens/running/marker-poc';
import {StopButton} from '@/components/stop-button';
import {SqliteStore,type SqlConnection} from '@/repositories/sqlite-store';
import {CYCLING_PROFILE} from '@/domain/measurement-profile';
import {CYCLING_SETTINGS_KEY} from '@/repositories/cycling-settings';
import {connection,resetNative} from '@/test/native-driver';
import {RunService} from '@/services/run-service';
import type {CyclingDraft} from '@/repositories/cycling-recorder';

const mockNavigation={addListener:jest.fn(()=>()=>{}),canGoBack:()=>false,goBack:jest.fn(),dispatch:jest.fn()};
let mockStore:SqliteStore;
jest.mock('@/repositories/cycling-database',()=>({cyclingDatabase:async()=>mockStore}));
jest.mock('expo-router',()=>({router:{push:jest.fn(),replace:jest.fn()},useLocalSearchParams:()=>({id:'same-id'}),useNavigation:()=>mockNavigation,
 useFocusEffect:(fn:()=>void)=>jest.requireActual('react').useEffect(fn,[fn])}));
jest.mock('expo-application',()=>({applicationId:'app.runjourney.mobile.test',nativeApplicationVersion:'0.1.0',nativeBuildVersion:'41'}));
jest.mock('react-native-webview',()=>({WebView:'WebView'}));
jest.mock('expo-clipboard',()=>({setStringAsync:jest.fn()}));
jest.mock('firebase/auth',()=>({createUserWithEmailAndPassword:jest.fn(),signInWithEmailAndPassword:jest.fn(),signOut:jest.fn()}));
let db:DatabaseSync,running:SqliteStore,before:string,tree:ReactTestRenderer|undefined,failSettings=false;
const start=1800100000000;
const draft=():CyclingDraft=>({id:'same-id',startedAt:new Date(start).toISOString(),createdAt:'',updatedAt:'',distanceMeters:100,
 points:[0,5].map(second=>({timestamp:start+second*1000,latitude:35+second*20/111195,longitude:139,accuracy:5,speed:20})),
 features:{autoStop:false,break:true},cyclingSettings:{version:1,voice:true,autoStop:false,map:false}});
async function mount(component:ComponentType,runtime=CYCLING_UI_RUNTIME){
 await act(async()=>{tree=create(createElement(ActivityRuntimeProvider,{value:runtime},createElement(component)));});
}
beforeEach(async()=>{
 resetNative();db=new DatabaseSync(':memory:');failSettings=false;
 const sql:SqlConnection={execAsync:async text=>{db.exec(text);},runAsync:async(text,...args)=>{
  if(failSettings&&text.startsWith('INSERT INTO settings'))throw Error('synthetic settings I/O');return db.prepare(text).run(...args);},
 getAllAsync:async<T,>(text:string,...args:(string|number|null)[])=>db.prepare(text).all(...args) as T[]};
 mockStore=new SqliteStore(sql,CYCLING_PROFILE.distance);running=new SqliteStore(connection);
 const record={...draft(),endedAt:new Date(start+5000).toISOString()};
 await mockStore.saveDraft(record);await mockStore.complete(record);
 await running.setSetting('canary','running-settings');
 const runningRecord={...record,distanceMeters:20,points:record.points.map((point,index)=>({...point,latitude:36+index*20/111195,speed:4}))};
 await running.saveDraft(runningRecord);await running.complete(runningRecord);
 const oldTrash={...runningRecord,id:'running-expired-canary',trashedAt:start-8*86400000};await running.saveDraft(oldTrash);await running.complete(oldTrash);
 await running.db.runAsync('UPDATE runs SET protected=1 WHERE id=?','same-id');
 before=JSON.stringify(await running.snapshot());
 jest.spyOn(Date,'now').mockReturnValue(start+5000);jest.clearAllMocks();
});
afterEach(async()=>{if(tree){act(()=>tree!.unmount());tree=undefined;}expect(JSON.stringify(await running.snapshot())).toBe(before);db.close();jest.restoreAllMocks();});

test('shared history reads Cycling only and same-ID row opens Cycling detail',async()=>{
 const wrong=jest.spyOn(RunService,'getHistoryPage');await mount(History);
 const list=tree!.root.findByType(FlatList);expect(list.props.data).toHaveLength(1);
 expect(list.props.data[0].id).toBe('same-id');expect(wrong).not.toHaveBeenCalled();
 const row=list.props.renderItem({item:list.props.data[0]});act(()=>row.props.onPress());
 expect(router.push).toHaveBeenCalledWith({pathname:'/cycling/detail',params:{id:'same-id'}});
 expect(tree!.root.findAll(node=>node.props.testID==='open-trash').length).toBeGreaterThan(0);
 act(()=>tree!.root.findByProps({testID:'open-trash'}).props.onPress());expect(router.push).toHaveBeenLastCalledWith('/cycling/trash');
});

test('shared settings preserve old aggregate and unknown fields without Running writes',async()=>{
 await mockStore.setSetting(CYCLING_SETTINGS_KEY,JSON.stringify({...draft().cyclingSettings,opaque:'keep'}));
 await mount(Settings,{...CYCLING_UI_RUNTIME,ui:{...CYCLING_UI_RUNTIME.ui,advancedSettings:false}});const switches=()=>tree!.root.findAllByType(Switch);expect(switches()).toHaveLength(3);
 await act(async()=>{await switches()[0].props.onValueChange(true);});
 await act(async()=>{await switches()[1].props.onValueChange(true);});
 await act(async()=>{await switches()[2].props.onValueChange(false);});
 expect(JSON.parse((await mockStore.getSetting(CYCLING_SETTINGS_KEY))!)).toMatchObject({voice:false,autoStop:true,map:true,opaque:'keep'});
 const text=JSON.stringify(tree!.toJSON());expect(text).not.toContain('Cloud Sync');expect(text).not.toContain('Auto Stop Diagnostics');
});

test('shared measurement keeps Cycling speed and routes saved record to its own detail',async()=>{
 const active=draft(),saved={...active,endedAt:new Date(start+5000).toISOString()},refresh=jest.fn(async()=>{});
 const service={...CYCLING_UI_RUNTIME.service,restoreActiveRun:async()=>active,getActiveRun:async()=>active,
  stopRun:jest.fn(async()=>saved),subscribeFinish:()=>()=>{}};
 const value:ActivityUiRuntime={...CYCLING_UI_RUNTIME,service,afterChange:refresh};
 await mount(Measure,value);expect(JSON.stringify(tree!.toJSON())).toContain('72.0');
 await act(async()=>{await tree!.root.findByType(StopButton).props.onStop();});
 expect(service.stopRun).toHaveBeenCalledTimes(1);expect(refresh).toHaveBeenCalled();
 expect(router.replace).toHaveBeenCalledWith({pathname:'/cycling/run-summary',params:{id:'same-id'}});
});

test('shared detail publishes Cycling analysis/edit/trash and transfer',async()=>{
 await mount(Detail);const text=JSON.stringify(tree!.toJSON());expect(text).toContain('走行分析');
 expect(text).toContain('Analysis Markdown');expect(text).toContain('ごみ箱へ移動');
});

test('failed Cycling map setting write preserves aggregate and reports failure',async()=>{
 const alert=jest.spyOn(Alert,'alert').mockImplementation(()=>{});await mount(Settings);failSettings=true;
 await act(async()=>{await tree!.root.findByProps({accessibilityLabel:'履歴の地図・軌跡を有効にする'}).props.onValueChange(true);});
 expect(await mockStore.getSetting(CYCLING_SETTINGS_KEY)).toBeNull();
 expect(tree!.root.findByProps({accessibilityLabel:'履歴の地図・軌跡を有効にする'}).props.value).toBe(false);expect(alert).toHaveBeenCalled();
});

test('shared Cycling map keeps old OFF gate and returns to Cycling detail',async()=>{
 const source=jest.spyOn(CYCLING_UI_RUNTIME.repository,'pagedSource');await mount(MapScreen);
 expect(source).not.toHaveBeenCalled();expect(JSON.stringify(tree!.toJSON())).toContain('設定でOFF');
});

test('blocked Cycling START stays disabled and explains the pending owner',async()=>{
 const service={...CYCLING_UI_RUNTIME.service,restoreActiveRun:async()=>null,getActiveRun:async()=>null,subscribeFinish:()=>()=>{}};
 await mount(Measure,{...CYCLING_UI_RUNTIME,service,blocked:true});
 expect(JSON.stringify(tree!.toJSON())).toContain('開始・終了処理');
 expect(tree!.root.findAll(node=>node.props.accessibilityRole==='button'&&node.props.disabled===true).length).toBeGreaterThan(0);
});

test('Cycling map preference read failure is not reported as OFF',async()=>{
 jest.spyOn(CYCLING_UI_RUNTIME.mapSettings,'get').mockRejectedValueOnce(Error('synthetic read'));
 await mount(Detail);const text=JSON.stringify(tree!.toJSON());expect(text).toContain('地図設定を確認できません');expect(text).not.toContain('設定でOFF');
});

test.each([CloudSync])('unpublished Cycling auxiliary screen refuses access before using Running ports',async screen=>{
 const read=jest.spyOn(RunService,'getActiveRun');const original=JSON.stringify(await mockStore.snapshot());
 await mount(screen);expect(JSON.stringify(tree!.toJSON())).toContain('未接続');expect(read).not.toHaveBeenCalled();expect(JSON.stringify(await mockStore.snapshot())).toBe(original);
});

test.each([Diagnostics,SensorScreen,MarkerScreen])('Cycling diagnostic screens use scoped ports without touching Running or either database',async screen=>{
 const read=jest.spyOn(RunService,'getActiveRun');const original=JSON.stringify(await mockStore.snapshot());
 await mount(screen);expect(JSON.stringify(tree!.toJSON())).not.toContain('未接続');expect(read).not.toHaveBeenCalled();expect(JSON.stringify(await mockStore.snapshot())).toBe(original);
 expect(CYCLING_UI_RUNTIME.diagnostics).not.toBe(RUNNING_UI_RUNTIME.diagnostics);
});

test('route mapping preserves legacy Running relative links and never crosses into Running from Cycling',()=>{
 expect(activityRoute('running','history-group-detail',{id:'x'})).toEqual({pathname:'./history-group-detail',params:{id:'x'}});
 expect(activityRoute('cycling','run-map',{id:'x'})).toEqual({pathname:'/cycling/map',params:{id:'x'}});
});


test('Running diagnostic resource screens explain the other-purpose restriction before reading ports',async()=>{
 const spy=jest.spyOn(environment,'useActivityResourceBlocked').mockReturnValue(true);
 const runtime={...RUNNING_UI_RUNTIME,diagnostics:{...RUNNING_UI_RUNTIME.diagnostics!,native:jest.fn(()=>{throw Error('must not read resources');})}};
 try {
  for(const screen of [Diagnostics,SensorScreen,MarkerScreen]) {
   await mount(screen,runtime);
   expect(JSON.stringify(tree!.toJSON())).toContain('別用途の計測中');
   expect(runtime.diagnostics.native).not.toHaveBeenCalled();
   await act(async()=>{tree!.unmount();});
  }
 }finally{spy.mockRestore();}
});


test('Cycling full shared settings expose pace/clock and persist a faster target only in the Cycling store',async()=>{
 await mount(Settings);
 const text=JSON.stringify(tree!.toJSON());expect(text).toContain('ペース走（次のSTARTから）');expect(text).toContain('現在時刻の定期音声案内');
 await act(async()=>{tree!.root.findByProps({accessibilityLabel:'一定ペース走'}).props.onValueChange(true);});
 const inputs=tree!.root.findAllByType(TextInput);
 const pace=inputs.find(input=>input.props.value==='6:15')!;expect(pace).toBeDefined();
 await act(async()=>{pace.props.onChangeText('1:30');});
 const save=tree!.root.findByProps({accessibilityLabel:'ペース走設定を保存'});expect(save.props.disabled).toBe(false);
 await act(async()=>{save.props.onPress();});
 const settings=JSON.parse((await mockStore.getSetting('@runjourney/pace-workout/v1'))!);
 expect(settings).toMatchObject({enabled:true,paceSecPerKm:90});expect(JSON.stringify(tree!.toJSON())).toContain('40.0');
 expect(JSON.stringify(await running.snapshot())).toBe(before);
});


test.each(['restore','delete'] as const)('Cycling detail trash and %s use shared handlers and preserve Running GPS/protection/expired trash',async action=>{
 const raw=JSON.stringify((await mockStore.getRun('same-id'))!.points),alert=jest.spyOn(Alert,'alert').mockImplementation(()=>{});
 await mount(Detail);act(()=>tree!.root.findByProps({testID:'move-to-trash'}).props.onPress());
 const buttons=alert.mock.calls.at(-1)![2]!;await act(async()=>{await buttons.find(button=>button.style==='destructive')!.onPress!();});
 expect(await mockStore.getRun('same-id')).toMatchObject({trashedAt:start+5000});
 expect(router.replace).toHaveBeenLastCalledWith('/cycling/history');
 await act(async()=>{tree!.unmount();});await mount(TrashScreen);
 const list=tree!.root.findByType(FlatList);expect(list.props.data).toHaveLength(1);
 await act(async()=>{await tree!.root.findAllByProps({testID:action+'-same-id'}).find(node=>typeof node.props.onPress==='function')!.props.onPress();});
 if(action==='delete')await act(async()=>{await alert.mock.calls.at(-1)![2]!.find(button=>button.style==='destructive')!.onPress!();});
 if(action==='restore'){
  expect(await mockStore.getRun('same-id')).not.toHaveProperty('trashedAt');
  expect(JSON.stringify((await mockStore.getRun('same-id'))!.points)).toBe(raw);
 }else expect(await mockStore.getRun('same-id')).toBeNull();
 expect(JSON.stringify(await running.snapshot())).toBe(before);
});

test('Cycling groups use the shared grouping implementation and keep original GPS and Running settings untouched',async()=>{
 const first=(await mockStore.getRun('same-id'))!,raw=JSON.stringify(first.points);
 const second={...first,id:'cycling-second',startedAt:new Date(start+10000).toISOString(),endedAt:new Date(start+15000).toISOString(),points:first.points.map(p=>({...p,timestamp:p.timestamp+10000}))};
 await mockStore.saveDraft(second);await mockStore.complete(second);
 const group=await CYCLING_UI_RUNTIME.groups.create(['same-id','cycling-second']);
 expect((await CYCLING_UI_RUNTIME.groups.get()).map(g=>g.id)).toContain(group.id);
 const view=await CYCLING_UI_RUNTIME.groups.preview(group.memberIds,false);
 expect(view.memberIds).toHaveLength(2);
 await CYCLING_UI_RUNTIME.groups.remove(group.id);expect(await CYCLING_UI_RUNTIME.groups.get()).toHaveLength(0);
 expect(JSON.stringify((await mockStore.getRun('same-id'))!.points)).toBe(raw);
 expect(JSON.stringify(await running.snapshot())).toBe(before);
});

test('Cycling backup screen is enabled with its own codec and makes the sport boundary visible',async()=>{
 const wrong=jest.spyOn(RunService,'getActiveRun');await mount(DataTransfer);
 expect(JSON.stringify(tree!.toJSON())).toContain('サイクリング専用');expect(wrong).not.toHaveBeenCalled();
 expect(tree!.root.findByProps({testID:'backup-select'})).toBeDefined();
 expect(JSON.stringify(await running.snapshot())).toBe(before);
});


test.each([CYCLING_UI_RUNTIME,RUNNING_UI_RUNTIME])('shared actual measurement screen shows installed identity independently of activity',async runtime=>{
 const service={...runtime.service,restoreActiveRun:async()=>null,getActiveRun:async()=>null,subscribeFinish:()=>()=>{}};
 await mount(Measure,{...runtime,service});
 expect(tree!.root.findByProps({testID:'build-identity'}).props.children.flat().join('')).toBe('RunJourney Test v41');
 expect(JSON.stringify(tree!.toJSON())).not.toContain('sensors-v37');
});
