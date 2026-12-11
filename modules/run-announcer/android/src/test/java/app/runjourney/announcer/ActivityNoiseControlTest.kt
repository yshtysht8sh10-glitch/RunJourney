package app.runjourney.announcer

import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk=[28])
class ActivityNoiseControlTest {
 private val context get()=RuntimeEnvironment.getApplication()
 private lateinit var ownership:MeasurementOwnership
 private lateinit var binding:JSONObject
 @Before fun setup(){
  java.io.File(context.noBackupFilesDir,"measurement-ownership-v1").deleteRecursively()
  NoiseState.running=false;NoiseState.measurementRunId="";NoiseState.measurementPurpose="running";NoiseState.status="OFF"
  context.getSharedPreferences(RunAnnouncerService.PREFS,0).edit().clear().commit()
  ownership=MeasurementOwnership(context,directorySync={},atomicReplace={source,target->
   java.nio.file.Files.move(source.toPath(),target.toPath(),java.nio.file.StandardCopyOption.ATOMIC_MOVE,java.nio.file.StandardCopyOption.REPLACE_EXISTING);Unit})
  val request=JSONObject().put("sessionId","same-id").put("purpose","cycling").put("profileVersion",1).put("databaseKey","runjourney-cycling.sqlite").put("startedAt",1000)
  binding=JSONObject(ownership.command("claim",request.toString())).getJSONObject("binding")
  ownership.command("activate",binding.toString())
 }
 @Test fun theSameControllerSupportsCyclingAndRejectsRunningBeforeChangingPreferences(){
  val control=ActivityNoiseControl(context){true}
  assertEquals("READY",control.control("enable","","cycling"))
  val prefs=context.getSharedPreferences(RunAnnouncerService.PREFS,0);val before=prefs.all.toMap()
  assertEquals("OTHER_MEASUREMENT",control.control("stop","","running"));assertEquals(before,prefs.all)
  assertEquals("MEASUREMENT_BINDING",control.control("start","cycling:wrong-id","cycling"));assertEquals(before,prefs.all)
  assertEquals("MEASUREMENT_ACTIVE",control.control("preview","preview","cycling"));assertEquals(before,prefs.all)
  assertEquals("OFF",control.control("stop","","cycling"));assertTrue(prefs.getBoolean("noiseUserStopped",false))
 }
 @Test fun idleOutroRemainsOwnedAndTheNotificationStillOffersAnExplicitMicrophoneStop(){
  ownership.command("stop",binding.toString());ownership.command("finish",binding.toString())
  NoiseState.running=true;NoiseState.measurementRunId="cycling:same-id";NoiseState.measurementPurpose="cycling"
  val control=ActivityNoiseControl(context){true};val prefs=context.getSharedPreferences(RunAnnouncerService.PREFS,0)
  val before=prefs.all.toMap()
  assertEquals("OTHER_MEASUREMENT",control.control("pause","","running"));assertEquals(before,prefs.all)
  assertEquals("PAUSED",control.control("pause","","cycling"))
  val controller=Robolectric.buildService(NoiseMonitorService::class.java).create()
  try{controller.get().onStartCommand(android.content.Intent(context,NoiseMonitorService::class.java).setAction("STOP"),0,1)
   assertTrue(prefs.getBoolean("noiseUserStopped",false))
  }finally{controller.destroy();NoiseState.running=false;NoiseState.measurementRunId=""}
 }
 @Test fun cyclingPreviewHasExplicitResourcePurposeSoOffAndPauseCannotBeMisclassifiedAsRunning(){
  ownership.command("stop",binding.toString());ownership.command("finish",binding.toString())
  NoiseState.running=true;NoiseState.measurementRunId="preview";NoiseState.measurementPurpose="cycling"
  val control=ActivityNoiseControl(context){true}
  assertEquals("OTHER_MEASUREMENT",control.control("pause","","running"))
  assertEquals("PAUSED",control.control("pause","","cycling"))
  assertEquals("OFF",control.control("stop","","cycling"))
  assertTrue(context.getSharedPreferences(RunAnnouncerService.PREFS,0).getBoolean("noiseUserStopped",false))
  NoiseState.running=false;NoiseState.measurementPurpose="running"
 }

}
