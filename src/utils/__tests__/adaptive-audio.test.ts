import { AdaptiveAudio,createAdaptiveAudio } from '@/services/adaptive-audio';
import { AppState, PermissionsAndroid, Platform } from 'react-native';
import Storage from '@/repositories/storage';
import native from '../../../modules/run-announcer';
import { resetNative } from '@/test/native-driver';
jest.mock('../../../modules/run-announcer', () => ({ __esModule: true, default: { noiseControl: jest.fn(() => 'STARTING'), noiseDiagnostics: jest.fn() } }));
const originalAppState = Object.getOwnPropertyDescriptor(AppState, 'currentState')!;
beforeEach(() => { resetNative(); jest.clearAllMocks(); jest.replaceProperty(Platform, 'OS', 'android'); Object.defineProperty(AppState, 'currentState', { value: 'active', writable: true, configurable: true }); });
afterEach(() => { jest.restoreAllMocks(); Object.defineProperty(AppState, 'currentState', originalAppState); });
test('OFF by default; denied microphone never starts or enables capture', async () => {
  expect(await AdaptiveAudio.enabled()).toBe(false);
  jest.spyOn(PermissionsAndroid, 'request').mockResolvedValue(PermissionsAndroid.RESULTS.DENIED);
  expect(await AdaptiveAudio.setEnabled(true)).toBe(false);
  expect(await AdaptiveAudio.enabled()).toBe(false); expect(native.noiseControl).not.toHaveBeenCalled();
});
test('explicit grant starts only during visible, audible runs; OFF stops capture', async () => {
  jest.spyOn(PermissionsAndroid, 'request').mockResolvedValue(PermissionsAndroid.RESULTS.GRANTED);
  expect(await AdaptiveAudio.setEnabled(true)).toBe(true);
  jest.mocked(native.noiseControl!).mockClear();
  await AdaptiveAudio.start('r'); expect(native.noiseControl).not.toHaveBeenCalled();
  await Storage.setItem('@runjourney/voice-announcement/v1', 'on');
  await AdaptiveAudio.start('r'); expect(native.noiseControl).toHaveBeenLastCalledWith('start', 'r');
  jest.mocked(native.noiseControl!).mockClear(); jest.replaceProperty(AppState, 'currentState', 'background');
  await AdaptiveAudio.start('r'); expect(native.noiseControl).not.toHaveBeenCalled();
  await AdaptiveAudio.setEnabled(false); expect(native.noiseControl).toHaveBeenLastCalledWith('stop', '');
});
test('native microphone restriction is isolated from normal recording', async () => {
  jest.mocked(native.noiseControl!).mockImplementation(() => { throw Error('microphone restricted'); });
  expect(() => AdaptiveAudio.finish()).not.toThrow(); expect(() => AdaptiveAudio.stop()).not.toThrow();
});

test('lifecycle pause preserves explicit microphone configuration and does not latch user STOP',async()=>{
 jest.mocked(native.noiseControl!).mockImplementation(()=> 'STARTING');
 AdaptiveAudio.stop();expect(native.noiseControl).toHaveBeenLastCalledWith('pause','');
 await AdaptiveAudio.setEnabled(false);expect(native.noiseControl).toHaveBeenLastCalledWith('stop','');
});


test('Cycling uses the same audio factory with its explicit Native purpose, including OFF after a JS restart',async()=>{
 const values=new Map<string,string>([['@runjourney/voice-announcement/v1','on']]);
 const store={getItem:async(key:string)=>values.get(key)??null,setItem:async(key:string,value:string)=>{values.set(key,value);}};
 native.activityNoiseControl=jest.fn(()=> 'STARTING');
 jest.spyOn(PermissionsAndroid,'request').mockResolvedValue(PermissionsAndroid.RESULTS.GRANTED);
 const cycle=createAdaptiveAudio(store,id=>'cycling:'+id,true);
 try {
  await cycle.setEnabled(true);await cycle.start('same-id');
  expect(native.activityNoiseControl).toHaveBeenCalledWith('start','cycling:same-id','cycling');
  const restored=createAdaptiveAudio(store,id=>'cycling:'+id,true);await restored.setEnabled(false);
  expect(native.activityNoiseControl).toHaveBeenLastCalledWith('stop','','cycling');
  expect(native.noiseControl).not.toHaveBeenCalled();cycle.stop();
  delete native.activityNoiseControl;
  expect(await cycle.setEnabled(true)).toBe(false);expect(await cycle.enabled()).toBe(false);
  expect(native.noiseControl).not.toHaveBeenCalled();
 }finally{delete native.activityNoiseControl;cycle.stop();}
});
