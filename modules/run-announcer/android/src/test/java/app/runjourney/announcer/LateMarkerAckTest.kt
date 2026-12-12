package app.runjourney.announcer
import android.content.ContextWrapper
import android.os.Handler
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
@RunWith(RobolectricTestRunner::class)
@Config(sdk=[28])
class LateMarkerAckTest {
 @Test fun oldSavedMarkerMustNotAdvanceTheNewSensorSession() {
  val c=object:ContextWrapper(RuntimeEnvironment.getApplication()){override fun getPackageName()="app.runjourney.mobile.test"}
  val sensor=SensorDiagnosticEngine("cycling")
  fun field(name:String)=SensorDiagnosticEngine::class.java.getDeclaredField(name).apply{isAccessible=true}
  fun set(name:String,value:Any?){field(name).set(sensor,value)}
  set("state","RECORDING");set("mode","RUN");set("session","new-sensor-session");set("runId","new-run");set("labelCount",0)
  // No sensor registration, disk, keys or GPS. Skip the synthetic writer while observing actor admission.
  set("writerFailed",true)
  val oldAck=JSONObject().put("sensorSessionId","old-sensor-session").put("runId","old-run").put("markerSessionId","old-marker").put("markerIndex",0)
  sensor.marker(c,oldAck)
  shadowOf((field("handler").get(sensor) as Handler).looper).idle()
  assertEquals("old ACK must not increment the replacement capture",0,field("labelCount").getInt(sensor))
 }
 @Test fun currentIdentityAdvancesButQueuedOldIdentityDoesNot() {
  val c=object:ContextWrapper(RuntimeEnvironment.getApplication()){override fun getPackageName()="app.runjourney.mobile.test"}
  val sensor=SensorDiagnosticEngine("cycling")
  fun field(name:String)=SensorDiagnosticEngine::class.java.getDeclaredField(name).apply{isAccessible=true}
  fun set(name:String,value:Any?){field(name).set(sensor,value)}
  set("state","RECORDING");set("mode","RUN");set("session","sensor-a");set("runId","same-run");set("writerFailed",true)
  val handler=field("handler").get(sensor) as Handler
  val payload=JSONObject().put("sensorSessionId","sensor-a").put("runId","same-run").put("markerIndex",0)
  sensor.marker(c,payload);shadowOf(handler.looper).idle()
  assertEquals(1,field("labelCount").getInt(sensor))
  sensor.marker(c,payload)
  set("session","sensor-b");set("labelCount",0)
  shadowOf(handler.looper).idle()
  assertEquals(0,field("labelCount").getInt(sensor))
  sensor.marker(c,payload);shadowOf(handler.looper).idle()
  assertEquals(0,field("labelCount").getInt(sensor))
 }
}
