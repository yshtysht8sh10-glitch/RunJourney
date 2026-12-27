import * as Application from 'expo-application';
import { Platform } from 'react-native';
import { testSaveDraftProfiler } from '@/services/save-draft-performance';
jest.mock('expo-application',()=>({applicationId:'app.runjourney.mobile.test'}));

test('iOS Test is not enabled by the Android-only instrumentation',()=>{
  jest.replaceProperty(Platform,'OS','ios');jest.replaceProperty(Application,'applicationId','app.runjourney.mobile.test');
  expect(testSaveDraftProfiler('running')).toBeUndefined();jest.restoreAllMocks();
});
test.each(['app.runjourney.mobile','app.runjourney.mobile.pace','app.runjourney.mobile.debug',null])('performance log disabled for %s',id=>{
  jest.replaceProperty(Platform,'OS','android');jest.replaceProperty(Application,'applicationId',id);
  expect(testSaveDraftProfiler('running')).toBeUndefined();jest.restoreAllMocks();
});
test.each(['running','cycling'] as const)('Android Test enables the same profiler for %s',purpose=>{
  jest.replaceProperty(Platform,'OS','android');jest.replaceProperty(Application,'applicationId','app.runjourney.mobile.test');
  expect(testSaveDraftProfiler(purpose)).toBeDefined();jest.restoreAllMocks();
});
