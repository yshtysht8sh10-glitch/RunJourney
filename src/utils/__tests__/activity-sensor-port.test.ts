import {createActivitySensorPort} from '@/services/activity-sensor-port';
import {createSensorDiagnostics} from '@/services/sensor-diagnostics';
import {DetectorJournalRecorder} from '@/services/detector-journal';
type Bridge=typeof import('../../../modules/run-announcer').default;
function fixture(){
 const api={activitySensorVersion:()=>1,activitySensorControl:jest.fn(()=>true),activitySensorStats:jest.fn(()=>JSON.stringify({state:'RECORDING',accelCount:5,gyroCount:6})),activitySensorGps:jest.fn(),activitySensorRead:jest.fn(async()=>'{}'),activityDiagnosticAuditRead:jest.fn(async()=>'{}'),activitySensorNotificationsAllowed:jest.fn(()=>true),
 sensorControl:jest.fn(()=>{throw Error('Running fallback');}),sensorGps:jest.fn(()=>{throw Error('Running fallback');})};
 const port=createActivitySensorPort('cycling',()=>api as unknown as Bridge);
 const journal=new DetectorJournalRecorder({open:async()=>'',offer:()=>true,stop:()=>{}},()=>true);journal.status='ARMED';
 return {api,port,journal,sensor:createSensorDiagnostics({native:()=>port.native,journal,available:()=>port.available()})};
}
test('shared observer sends begin/GPS/end and reads counts only through fixed Cycling methods',()=>{
 const {api,sensor}=fixture();sensor.begin('c-id');
 sensor.gps([{timestamp:1000,diagnosticElapsedNanos:'1',diagnosticSerializedNanos:'2'}],1010);sensor.end('c-id');
 expect(api.activitySensorControl.mock.calls).toEqual([['cycling','gpsStatus','ARMED'],['cycling','begin','c-id'],['cycling','gpsStatus','ARMED'],['cycling','endRun','c-id']]);
 expect(api.activitySensorGps).toHaveBeenCalledWith('cycling',expect.any(String));
 const [,payload]=api.activitySensorGps.mock.calls[0] as unknown as [string,string];expect(JSON.parse(payload)).toMatchObject({runId:'c-id',epochMs:1000,fixElapsedNs:'1',serializedElapsedNs:'2'});
 expect(sensor.status()).toMatchObject({sensor:{state:'RECORDING',accelCount:5,gyroCount:6},marker:{state:'UNAVAILABLE',accepting:false}});
 expect(api.sensorControl).not.toHaveBeenCalled();expect(api.sensorGps).not.toHaveBeenCalled();
});
test('missing API cannot arm and malformed state or failed GPS never reports success or rejects normal input',()=>{
 const {api,port,sensor}=fixture();api.activitySensorStats.mockReturnValueOnce('{');expect(sensor.status()).toMatchObject({sensor:{state:'FAILED'},marker:{accepting:false}});
 api.activitySensorGps.mockImplementation(()=>{throw Error('diagnostic failed');});expect(()=>sensor.gps([{timestamp:1}],2)).not.toThrow();
 const legacy=createActivitySensorPort('cycling',()=>({sensorControl:api.sensorControl}) as unknown as Bridge);expect(legacy.available()).toBe(false);
 const observer=createSensorDiagnostics({native:()=>legacy.native,journal:fixture().journal,available:()=>legacy.available()});expect(observer.control('arm','POCKET')).toBe(false);expect(observer.status()).toBeNull();
 expect(port.available()).toBe(true);expect(api.sensorControl).not.toHaveBeenCalled();
});
