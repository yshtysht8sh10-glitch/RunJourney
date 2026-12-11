package app.runjourney.announcer

import android.content.ContextWrapper
import java.io.File
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk=[28])
class ActivitySensorScopeTest {
 private val context get()=object:ContextWrapper(RuntimeEnvironment.getApplication()){override fun getPackageName()="app.runjourney.mobile.test"}
 private fun set(actor:SensorDiagnosticEngine,name:String,value:Any?){SensorDiagnosticEngine::class.java.getDeclaredField(name).apply{isAccessible=true}.set(actor,value)}
 @Test fun actorsRetainIndependentArmedStateAndLifecycleDestinations(){
  val r=SensorDiagnostics;val c=SensorDiagnostics.forPurpose("cycling")
  set(r,"initialized",true);set(c,"initialized",true)
  set(r,"runId","same");set(c,"runId","same");set(r,"session","r-session");set(c,"session","c-session")
  set(r,"state","ARMED");set(c,"state","OFF")
  assertEquals("r-session",r.associatedSessionId());assertEquals("c-session",c.associatedSessionId())
  assertNotEquals(DiagnosticAudit.preferencesName,DiagnosticAudit.forPurpose("cycling").preferencesName)
  assertEquals("diagnostic-lifecycle-v36",DiagnosticAudit.preferencesName)
  assertFalse(r.recording());assertFalse(c.recording())
 }
 @Test fun physicalLeaseCannotBeStolenOrReleasedByOtherPurposeOrOldSession(){
  try{
   assertTrue(SensorCaptureLease.acquire("running","one"));assertFalse(SensorCaptureLease.acquire("cycling","one"))
   SensorCaptureLease.release("cycling","one");assertFalse(SensorCaptureLease.acquire("cycling","two"))
   SensorCaptureLease.release("running","one");assertTrue(SensorCaptureLease.acquire("cycling","two"))
   SensorCaptureLease.release("running","one");assertFalse(SensorCaptureLease.acquire("running","three"))
  }finally{SensorCaptureLease.release("running","one");SensorCaptureLease.release("cycling","two")}
 }
 @Test fun sharedMarkerWriterChecksTheCombinedFamilyQuotaBeforeWriting(){
  val root=java.nio.file.Files.createTempDirectory("synthetic-audit-quota").toFile()
  try{
   val file=File(root,"new.jsonl");val key=javax.crypto.KeyGenerator.getInstance("AES").apply{init(256)}.generateKey()
   val log=MarkerLog(file,key,totalUsage={10_000_000L})
   try{log.append("START",JSONObject());fail("quota")}catch(_:IllegalStateException){}
   assertFalse(file.exists())
  }finally{root.deleteRecursively()}
 }
 @Test fun oppositePurposeControlCannotModifyArmedActorWhileAnotherMeasurementOwnsGps(){
  File(context.noBackupFilesDir,"measurement-ownership-v1").deleteRecursively()
  val owner=MeasurementOwnership(context,directorySync={},atomicReplace={a,b->java.nio.file.Files.move(a.toPath(),b.toPath(),java.nio.file.StandardCopyOption.ATOMIC_MOVE,java.nio.file.StandardCopyOption.REPLACE_EXISTING);Unit})
  owner.command("claim",JSONObject().put("purpose","cycling").put("databaseKey","runjourney-cycling.sqlite").put("sessionId","cycle").put("profileVersion",1).put("startedAt",1000).toString())
  val r=SensorDiagnostics;val c=SensorDiagnostics.forPurpose("cycling");set(r,"initialized",true);set(c,"initialized",true)
  set(r,"gpsStatus","R_KEEP");set(c,"gpsStatus","C_OLD")
  assertFalse(r.control(context,"gpsStatus","BAD"));assertTrue(c.control(context,"gpsStatus","C_ONLY"))
  fun get(actor:SensorDiagnosticEngine)=SensorDiagnosticEngine::class.java.getDeclaredField("gpsStatus").apply{isAccessible=true}.get(actor)
  assertEquals("R_KEEP",get(r));assertEquals("C_ONLY",get(c))
 }
}
