import {createElement} from 'react';
import {act,create,type ReactTestRenderer} from 'react-test-renderer';
import {ScrollView,Text} from 'react-native';
import {BuildInfo} from '@/components/build-info';
import TopLayout from '@/app/top/_layout';
const mockNative:{id:string|null;version:string|null;code:string|null}={id:null,version:null,code:null};
const mockSettings={assistantEnabled:true};
let mockTab='index';
const mockConfig={version:'37.0.0',android:{versionCode:37},extra:{buildGitHash:'24a58e3+sensors-v37-integration-preserved',buildId:'local',buildFeatures:{sensorDiagnostics:true,marker:true,paceIsolated:false}}};
jest.mock('expo-application',()=>({get applicationId(){return mockNative.id;},get nativeApplicationVersion(){return mockNative.version;},get nativeBuildVersion(){return mockNative.code;}}));
jest.mock('expo-constants',()=>({__esModule:true,default:{get expoConfig(){return mockConfig;}}}));
jest.mock('@/components/activity-environment',()=>({useActivityEnvironment:()=>({settings:mockSettings})}));
jest.mock('expo-router',()=>{
 const React=jest.requireActual('react');const RN=jest.requireActual('react-native');
 const Tabs=({screenOptions}:{screenOptions:{header:()=>unknown}})=>React.createElement(RN.View,null,screenOptions.header(),React.createElement(RN.ScrollView,{testID:'page-scroll'},React.createElement(RN.Text,null,mockTab)));
 Tabs.Screen=function MockTabScreen(){return null;};return {Tabs};
});
let tree:ReactTestRenderer;
const text=(id:string)=>tree.root.findByProps({testID:id}).props.children.flat().join('');
beforeEach(()=>{mockNative.id='app.runjourney.mobile.test';mockNative.version='0.1.0';mockNative.code='41';mockSettings.assistantEnabled=true;mockTab='index';});
afterEach(()=>{if(tree)act(()=>tree.unmount());});
test('installed code wins over stale config and old sensor suffix is never presented as a version',()=>{
 mockNative.code='40';act(()=>{tree=create(createElement(BuildInfo));});
 expect(text('build-identity')).toBe('RunJourney Test v40');expect(text('build-app-version')).toBe('App 0.1.0');expect(text('build-git')).toBe('Git: 24a58e3');
 expect(text('build-features')).toBe('構成: センサー診断 / マーカー');
 expect(JSON.stringify(tree.toJSON())).not.toContain('v37');expect(JSON.stringify(tree.toJSON())).not.toContain('37.0.0');
});
test.each([['app.runjourney.mobile','Production'],['unrecognized.test','Unknown'],[null,'Unknown'],['app.runjourney.mobile.debug','Development'],['app.runjourney.mobile.pace','Pace']])('identity %s is explicit, not inferred from JS mode', (id,kind)=>{
 mockNative.id=id;act(()=>{tree=create(createElement(BuildInfo));});expect(text('build-identity')).toBe(`RunJourney ${kind} v41`);
});
test('missing Native values remain unknown and never fall back to config version37',()=>{
 mockNative.id=null;mockNative.version=null;mockNative.code=null;act(()=>{tree=create(createElement(BuildInfo));});
 expect(text('build-identity')).toBe('RunJourney Unknown vunknown');expect(text('build-app-version')).toBe('App unknown');
});
test.each([true,false])('all TOP tabs keep the installed identity outside scroll content, assistant=%s',assistant=>{
 mockSettings.assistantEnabled=assistant;
 for(const tab of ['index','history','settings']){
  mockTab=tab;act(()=>{tree=create(createElement(TopLayout));});
  expect(text('build-identity')).toBe('RunJourney Test v41');
  expect(tree.root.findByType(ScrollView).findAllByType(BuildInfo)).toHaveLength(0);
  expect(tree.root.findAllByType(Text).length).toBeGreaterThan(2);
  act(()=>tree.unmount());
 }
});
test('build config separates commit metadata from diagnostic features without a historical version label',()=>{
 const configure=jest.requireActual('../../../app.config');
 const previousSensor=process.env.RUNJOURNEY_SENSOR_DIAGNOSTICS,previousMarker=process.env.RUNJOURNEY_MARKER_POC;
 try{
  process.env.RUNJOURNEY_SENSOR_DIAGNOSTICS='1';process.env.RUNJOURNEY_MARKER_POC='1';
  const config=configure({config:{extra:{buildGitHash:'old+sensors-v37'}}});
  expect(config.extra.buildGitHash).toMatch(/^[0-9a-f]{7,40}$/);
  expect(config.extra.buildFeatures).toMatchObject({sensorDiagnostics:true,marker:true});
 }finally{
  if(previousSensor===undefined)delete process.env.RUNJOURNEY_SENSOR_DIAGNOSTICS;else process.env.RUNJOURNEY_SENSOR_DIAGNOSTICS=previousSensor;
  if(previousMarker===undefined)delete process.env.RUNJOURNEY_MARKER_POC;else process.env.RUNJOURNEY_MARKER_POC=previousMarker;
 }
});
