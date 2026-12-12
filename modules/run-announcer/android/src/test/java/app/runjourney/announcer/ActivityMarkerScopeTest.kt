package app.runjourney.announcer

import android.content.ComponentName
import android.content.ContextWrapper
import android.content.Intent
import java.io.File
import java.nio.file.Files
import org.json.JSONObject
import org.junit.*
import org.junit.Assert.*
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk=[28])
class ActivityMarkerScopeTest {
 private lateinit var folder:File
 private lateinit var context:ContextWrapper
 private lateinit var owner:MeasurementOwnership
 private val intents=mutableListOf<Intent>()
 private var failDispatch=false
 private fun reset(){
  RunMarkerService::class.java.getDeclaredField("reserved").apply{isAccessible=true}.set(null,null)
  @Suppress("UNCHECKED_CAST") val states=RunMarkerService::class.java.getDeclaredField("states").apply{isAccessible=true}.get(null) as MutableMap<String,MarkerSessionState>
  states["running"]=MarkerSessionState("running");states["cycling"]=MarkerSessionState("cycling")
 }
 @Before fun setup(){
  reset();folder=Files.createTempDirectory("synthetic-marker-scope").toFile();intents.clear();failDispatch=false
  context=object:ContextWrapper(RuntimeEnvironment.getApplication()){
   override fun getPackageName()="app.runjourney.mobile.test"
   override fun getNoBackupFilesDir()=folder
   override fun startForegroundService(intent:Intent):ComponentName{if(failDispatch)throw IllegalStateException("synthetic dispatch failure");intents.add(intent);return ComponentName(packageName,RunMarkerService::class.java.name)}
  }
  owner=MeasurementOwnership(context,directorySync={},atomicReplace={a,b->Files.move(a.toPath(),b.toPath(),java.nio.file.StandardCopyOption.ATOMIC_MOVE,java.nio.file.StandardCopyOption.REPLACE_EXISTING);Unit})
  owner.command("read")
 }
 @After fun cleanup(){reset();check(folder.canonicalPath.startsWith(File(System.getProperty("java.io.tmpdir")).canonicalPath+File.separator));folder.deleteRecursively()}
 private fun claim(kind:String)=owner.command("claim",JSONObject().put("purpose",kind).put("databaseKey",if(kind=="running")"runjourney.sqlite" else "runjourney-cycling.sqlite").put("sessionId","same").put("profileVersion",1).put("startedAt",1000).toString())
 @Test fun purposeAndTokenReservationPreventsOppositeControlsAndFalseReady(){
  claim("cycling");assertTrue(RunMarkerService.control(context,"trial","cycling"));val token=intents.single().getStringExtra("markerToken")
  assertEquals("cycling",intents.single().getStringExtra("markerPurpose"));assertFalse(RunMarkerService.control(context,"trial","running"))
  assertTrue(RunMarkerService.control(context,"off","running"));assertEquals(1,intents.size)
  val c=JSONObject(RunMarkerService.stats(context,"cycling"));val r=JSONObject(RunMarkerService.stats(context,"running"))
  assertEquals("STARTING",c.getString("state"));assertFalse(c.getBoolean("accepting"));assertEquals(token,c.getString("sessionId"));assertEquals("OFF",r.getString("state"))
  assertTrue(RunMarkerService.control(context,"off","cycling"));assertEquals(token,intents.last().getStringExtra("markerToken"))
 }
 @Test fun acceptedOldPurposeCleanupRemainsScopedAfterMeasurementOwnerChanges(){
  assertTrue(RunMarkerService.control(context,"field","running"));val token=intents.single().getStringExtra("markerToken");claim("cycling")
  assertTrue(RunMarkerService.control(context,"off","running"));assertEquals(token,intents.last().getStringExtra("markerToken"));assertEquals("running",intents.last().getStringExtra("markerPurpose"))
  assertEquals("OFF",JSONObject(RunMarkerService.stats(context,"cycling")).getString("state"))
 }
 @Test fun dispatchFailureRestoresPriorSavedStateAndDoesNotLeaveFakeRunning(){
  val old=RunMarkerService.stateFor("cycling");old.state="SEALED";old.count=4;failDispatch=true
  assertFalse(RunMarkerService.control(context,"trial","cycling"));assertSame(old,RunMarkerService.stateFor("cycling"))
  assertEquals(4,JSONObject(RunMarkerService.stats(context,"cycling")).getInt("count"));assertTrue(intents.isEmpty())
 }
 @Test fun preparedMarkerAcceptsOnlyTheImmediateSamePurposeStartGeneration(){
  val state=MarkerSessionState("cycling","token").apply{controlGeneration=7;unbound=true}
  assertTrue(state.acceptsGeneration(7,false));assertTrue(state.acceptsGeneration(8,true));assertFalse(state.acceptsGeneration(8,false));assertFalse(state.acceptsGeneration(9,true))
  state.unbound=false;assertFalse(state.acceptsGeneration(8,true))
 }
}
