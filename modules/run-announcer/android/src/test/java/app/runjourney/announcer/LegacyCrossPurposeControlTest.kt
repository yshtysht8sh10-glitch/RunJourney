package app.runjourney.announcer

import android.os.Looper
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk=[28])
class LegacyCrossPurposeControlTest {
 @org.junit.Before fun resetSyntheticOwner() { java.io.File(RuntimeEnvironment.getApplication().noBackupFilesDir,"measurement-ownership-v1").deleteRecursively() }
 @Test fun runningLegacyStopCannotEndAnActiveCyclingVoiceContext() {
  val context=RuntimeEnvironment.getApplication()
  val ownership=MeasurementOwnership(context,directorySync={},atomicReplace={source,target->
   java.nio.file.Files.move(source.toPath(),target.toPath(),java.nio.file.StandardCopyOption.ATOMIC_MOVE,java.nio.file.StandardCopyOption.REPLACE_EXISTING);Unit})
  val request=JSONObject().put("sessionId","review-cycle").put("purpose","cycling").put("profileVersion",1).put("databaseKey","runjourney-cycling.sqlite").put("startedAt",1000)
  val binding=JSONObject(ownership.command("claim",request.toString())).getJSONObject("binding")
  ownership.command("activate",binding.toString())
  val controller=Robolectric.buildService(RunAnnouncerService::class.java).create()
  try{
   val service=controller.get()
   val id="cycling:review-cycle"
   val receive=RunAnnouncerService::class.java.getDeclaredMethod("receiveBatch",String::class.java).apply{isAccessible=true}
   val base=JSONObject().put("runId",id).put("measurementGeneration",binding.getLong("generation")).put("notices",JSONArray())
   receive.invoke(service,JSONObject(base.toString()).put("activityControl","start").put("activityStartedAt",1000).put("activityIntervalMs",300000).toString())
   val notice=JSONObject().put("id","$id:five:1").put("type","FIVE_MINUTES").put("message","review cycling body").put("priority",40)
    .put("expiresAt",System.currentTimeMillis()+20000).put("data",JSONObject().put("runId",id))
   receive.invoke(service,JSONObject(base.toString()).put("state","RUNNING").put("notices",JSONArray().put(notice)).toString())
   val messages=RunAnnouncerService::class.java.getDeclaredField("messages").apply{isAccessible=true}
   val ended=RunAnnouncerService::class.java.getDeclaredField("ended").apply{isAccessible=true}
   val prefs=context.getSharedPreferences(RunAnnouncerService.PREFS,0)
   assertTrue(prefs.getBoolean("running",false));assertEquals(1,(messages.get(service) as Collection<*>).size)
   // RunAnnouncerModule.stop invokes this shared closure without a Running ID.
   RunAnnouncerService.stopRunning!!.invoke();shadowOf(Looper.getMainLooper()).idle()
   assertTrue(prefs.getBoolean("running",false));assertFalse(ended.getBoolean(service))
   assertEquals(1,(messages.get(service) as Collection<*>).size)
   assertEquals("ACTIVE",JSONObject(ownership.command("read")).getJSONObject("binding").getString("status"))
   ownership.command("stop",binding.toString())
   val before=prefs.all.toMap()
   RunAnnouncerService.stopRunning!!.invoke();shadowOf(Looper.getMainLooper()).idle()
   assertEquals(before,prefs.all);assertEquals(1,(messages.get(service) as Collection<*>).size)
   // Even an intent accepted in an earlier idle generation cannot mutate this context.
   val stale=android.content.Intent(context,RunAnnouncerService::class.java).setAction(RunAnnouncerService.ACTION_START)
    .putExtra(LegacyMeasurementControl.GENERATION,binding.getLong("generation")-1)
   service.onStartCommand(stale,0,2)
   assertEquals(before,prefs.all);assertFalse(ended.getBoolean(service))
  }finally{controller.destroy()}
 }
 @Test fun delayedIdleRunningControlIsRejectedAfterCyclingClaims() {
  val context=RuntimeEnvironment.getApplication()
  val owner=MeasurementOwnership(context,directorySync={},atomicReplace={source,target->
   java.nio.file.Files.move(source.toPath(),target.toPath(),java.nio.file.StandardCopyOption.ATOMIC_MOVE,java.nio.file.StandardCopyOption.REPLACE_EXISTING);Unit})
  val ticket=LegacyMeasurementControl.ticket(context)!!
  var calls=0
  LegacyMeasurementControl.post(context,android.os.Handler(Looper.getMainLooper())) { calls++ }
  val request=JSONObject().put("sessionId","same-id").put("purpose","cycling").put("profileVersion",1).put("databaseKey","runjourney-cycling.sqlite").put("startedAt",1000)
  val binding=JSONObject(owner.command("claim",request.toString())).getJSONObject("binding")
  owner.command("activate",binding.toString())
  shadowOf(Looper.getMainLooper()).idle()
  assertEquals(0,calls)
  assertFalse(LegacyMeasurementControl.run(context,false,ticket){ true })
  assertTrue(LegacyMeasurementControl.forPurpose(context,"cycling",false){ true })
  assertFalse(SensorDiagnostics.control(context,"arm","HAND"))
  assertFalse(RunMarkerService.control(context,"protocol"))
  owner.command("stop",binding.toString())
  assertFalse(LegacyMeasurementControl.run(context,false){ true })
 }
 @Test fun runningAndIdleControlsRemainAvailableButOldGenerationCannotWrite() {
  val context=RuntimeEnvironment.getApplication()
  val owner=MeasurementOwnership(context,directorySync={},atomicReplace={source,target->
   java.nio.file.Files.move(source.toPath(),target.toPath(),java.nio.file.StandardCopyOption.ATOMIC_MOVE,java.nio.file.StandardCopyOption.REPLACE_EXISTING);Unit})
  assertTrue(LegacyMeasurementControl.run(context,false){ true })
  val request=JSONObject().put("sessionId","same-id").put("purpose","running").put("profileVersion",1).put("databaseKey","runjourney.sqlite").put("startedAt",1000)
  val binding=JSONObject(owner.command("claim",request.toString())).getJSONObject("binding")
  owner.command("activate",binding.toString())
  val ticket=LegacyMeasurementControl.ticket(context)!!
  assertTrue(LegacyMeasurementControl.run(context,false,ticket){ true })
  owner.command("stop",binding.toString());owner.command("finish",binding.toString())
  val next=JSONObject(owner.command("claim",request.toString())).getJSONObject("binding")
  owner.command("activate",next.toString())
  assertFalse(LegacyMeasurementControl.run(context,false,ticket){ true })
  val corrupt=java.io.File(context.noBackupFilesDir,"measurement-ownership-v1/owner.json")
  corrupt.writeText("unknown-format")
  assertFalse(LegacyMeasurementControl.run(context,false){ true })
  assertEquals("unknown-format",corrupt.readText())
 }

}
