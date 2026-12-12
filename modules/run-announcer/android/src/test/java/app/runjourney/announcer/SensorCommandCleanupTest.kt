package app.runjourney.announcer

import android.content.ContextWrapper
import android.os.Handler
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

/** Lifecycle-only synthetic actor state. No sensor registration, file or key. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk=[28])
class SensorCommandCleanupTest {
 private val context get() = object: ContextWrapper(RuntimeEnvironment.getApplication()) {
  override fun getPackageName() = "app.runjourney.mobile.test"
 }
 private fun field(name:String)=SensorDiagnosticEngine::class.java.getDeclaredField(name).apply{isAccessible=true}
 private fun set(name:String,value:Any?) { field(name).set(SensorDiagnostics,value) }
 private fun drain() { shadowOf((field("handler").get(SensorDiagnostics) as Handler).looper).idle() }
 private lateinit var owner:MeasurementOwnership
 private lateinit var binding:JSONObject
 @Before fun setup() {
  java.io.File(context.noBackupFilesDir,"measurement-ownership-v1").deleteRecursively()
  owner=MeasurementOwnership(context,directorySync={},atomicReplace={source,target->
   java.nio.file.Files.move(source.toPath(),target.toPath(),java.nio.file.StandardCopyOption.ATOMIC_MOVE,java.nio.file.StandardCopyOption.REPLACE_EXISTING);Unit})
  val request=JSONObject().put("sessionId","old-running").put("purpose","running").put("profileVersion",1).put("databaseKey","runjourney.sqlite").put("startedAt",1000)
  binding=JSONObject(owner.command("claim",request.toString())).getJSONObject("binding")
  owner.command("activate",binding.toString())
  set("initialized",true);set("context",null);set("session","old-sensor");set("runId","old-running");set("mode","RUN");set("state","RECORDING");set("endReason","")
 }
 @Test fun acceptedEndCleansItsOwnCaptureAfterOwnerMovesToCycling() {
  assertTrue(SensorDiagnostics.control(context,"endRun","old-running"))
  owner.command("stop",binding.toString());owner.command("finish",binding.toString())
  val request=JSONObject().put("sessionId","new-cycling").put("purpose","cycling").put("profileVersion",1).put("databaseKey","runjourney-cycling.sqlite").put("startedAt",2000)
  val next=JSONObject(owner.command("claim",request.toString())).getJSONObject("binding")
  owner.command("activate",next.toString());drain()
  assertEquals("RUN_FINISH",field("endReason").get(SensorDiagnostics))
  assertNotEquals("RECORDING",field("state").get(SensorDiagnostics))
 }
 @Test fun oldEndCannotCloseAReplacedDiagnosticSessionEvenWithTheSameRunId() {
  assertTrue(SensorDiagnostics.control(context,"endRun","old-running"))
  set("session","replacement-sensor");drain()
  assertEquals("RECORDING",field("state").get(SensorDiagnostics));assertEquals("",field("endReason").get(SensorDiagnostics))
 }
}
