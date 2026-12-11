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
  NoiseState.controlToken=null;NoiseState.captureToken=null;NoiseState.running=false;NoiseState.measurementRunId="";NoiseState.measurementPurpose="running";NoiseState.status="OFF"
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

 private fun idle(){ownership.command("stop",binding.toString());ownership.command("finish",binding.toString())}
 private class DeferredContext(base:android.content.Context):android.content.ContextWrapper(base){
  var last:android.content.Intent?=null;var fail=false;var starts=0
  override fun checkSelfPermission(permission:String)=android.content.pm.PackageManager.PERMISSION_GRANTED
  override fun startForegroundService(intent:android.content.Intent):android.content.ComponentName {
   if(fail)throw IllegalStateException("synthetic start restriction")
   starts++;last=intent;return android.content.ComponentName(packageName,NoiseMonitorService::class.java.name)
  }
  override fun stopService(intent:android.content.Intent)=true
 }
 @Test fun previewReservationRejectsOtherPurposeBeforeAnySamplesAndOwnOffCancelsThePendingIntent(){
  idle();val deferred=DeferredContext(context);val control=ActivityNoiseControl(deferred){true}
  assertEquals("STARTING",control.control("preview","preview","cycling"));assertFalse(NoiseState.running)
  val token=NoiseState.controlToken;assertNotNull(token);assertEquals("cycling",NoiseState.measurementPurpose)
  val prefs=context.getSharedPreferences(RunAnnouncerService.PREFS,0);val before=prefs.all.toMap()
  assertEquals("OTHER_MEASUREMENT",control.control("stop","","running"));assertEquals(before,prefs.all);assertEquals(token,NoiseState.controlToken)
  val pending=deferred.last!!
  assertEquals("OFF",control.control("stop","","cycling"));assertNull(NoiseState.controlToken)
  assertEquals("STARTING",control.control("preview","preview","running"));val next=NoiseState.controlToken
  val controller=Robolectric.buildService(NoiseMonitorService::class.java).create()
  try{controller.get().onStartCommand(pending,0,1)}finally{controller.destroy()}
  assertEquals(next,NoiseState.controlToken);assertEquals("running",NoiseState.measurementPurpose);assertEquals("STARTING",NoiseState.status)
 }
 @Test fun failedStartReleasesItsReservationAndDoesNotBlockTheOtherSport(){
  idle();val deferred=DeferredContext(context);deferred.fail=true
  val control=ActivityNoiseControl(deferred){true}
  assertEquals("START_RESTRICTED",control.control("preview","preview","cycling"));assertNull(NoiseState.controlToken)
  assertEquals("READY",control.control("enable","","running"))
 }
 @Test fun permissionRevokedAfterDispatchReleasesOnlyThatPendingResourceOnDestroy(){
  idle();val deferred=DeferredContext(context);val control=ActivityNoiseControl(deferred){true}
  assertEquals("STARTING",control.control("preview","preview","cycling"))
  org.robolectric.Shadows.shadowOf(context).denyPermissions(android.Manifest.permission.RECORD_AUDIO)
  val controller=Robolectric.buildService(NoiseMonitorService::class.java).create()
  try{controller.get().onStartCommand(deferred.last!!,0,1)}finally{controller.destroy()}
  assertNull(NoiseState.controlToken);assertFalse(NoiseState.running)
  assertEquals("READY",control.control("enable","","running"))
 }

 @Test fun aFailedReplacementDoesNotLeaveAnUnstartedReservationLatched(){
  idle();val deferred=DeferredContext(context);val control=ActivityNoiseControl(deferred){true}
  assertEquals("STARTING",control.control("preview","preview","cycling"));assertNotNull(NoiseState.controlToken)
  deferred.fail=true
  assertEquals("START_RESTRICTED",control.control("preview","preview","cycling"));assertNull(NoiseState.controlToken)
  assertEquals("READY",control.control("enable","","running"))
 }

 @Test fun cancellingThePendingPreviewAlsoCancelsItsDelayedTestSpeech(){
  idle();val deferred=DeferredContext(context);val control=ActivityNoiseControl(deferred){true}
  assertEquals("STARTING",control.control("preview","preview","cycling"))
  assertEquals("OFF",control.control("stop","","cycling"))
  org.robolectric.Shadows.shadowOf(android.os.Looper.getMainLooper()).idleFor(java.time.Duration.ofSeconds(3))
  assertEquals(1,deferred.starts)
 }

 @Test fun anOldPhysicalWorkerCannotPublishOrReleaseANewerCapture(){
  idle();val controller=Robolectric.buildService(NoiseMonitorService::class.java).create();val service=controller.get()
  fun field(name:String)=NoiseMonitorService::class.java.getDeclaredField(name).apply{isAccessible=true}
  field("controlToken").set(service,"old-request");field("capture").setBoolean(service,true)
  NoiseState.controlToken="new-request";NoiseState.captureToken="new-request";NoiseState.running=true;NoiseState.status="MONITORING"
  try{
   try{NoiseMonitorService::class.java.getDeclaredMethod("publishCapture").apply{isAccessible=true}.invoke(service);fail("old worker must not publish")}
   catch(error:java.lang.reflect.InvocationTargetException){assertTrue(error.cause is IllegalStateException)}
   NoiseMonitorService::class.java.getDeclaredMethod("releaseResource").apply{isAccessible=true}.invoke(service)
   assertEquals("new-request",NoiseState.controlToken);assertEquals("new-request",NoiseState.captureToken);assertTrue(NoiseState.running)
  }finally{controller.destroy();NoiseState.controlToken=null;NoiseState.captureToken=null;NoiseState.running=false}
 }

}
