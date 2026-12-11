package app.runjourney.announcer

import android.content.Context
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import java.io.File

@RunWith(RobolectricTestRunner::class)
@Config(sdk=[28])
class MeasurementMaintenanceTest {
 private val context:Context get()=RuntimeEnvironment.getApplication()
 private fun owner()=MeasurementOwnership(context,directorySync={},atomicReplace={a,b->java.nio.file.Files.move(a.toPath(),b.toPath(),java.nio.file.StandardCopyOption.ATOMIC_MOVE,java.nio.file.StandardCopyOption.REPLACE_EXISTING);Unit})
 private fun rejected(block:()->Unit){try{block();fail("expected rejection")}catch(_:IllegalStateException){}}
 private fun begin(o:MeasurementOwnership,module:String="module",purpose:String="cycling")=JSONObject(o.maintain(module,"begin",JSONObject().put("purpose",purpose).toString())).getString("token")
 private fun complete(o:MeasurementOwnership,t:String,draft:JSONObject?=null,module:String="module")=o.maintain(module,"complete",JSONObject().put("token",t).put("draft",draft?:JSONObject.NULL).toString())
 private fun claim(o:MeasurementOwnership)=o.command("claim",JSONObject().put("purpose","running").put("databaseKey","runjourney.sqlite").put("profileVersion",1).put("sessionId","running").put("startedAt",1000).toString())
 @Before fun setup(){File(context.noBackupFilesDir,"measurement-ownership-v1").deleteRecursively()}
 @Test fun idleAcquisitionAndAllStartsAreAtomicAcrossOwnerInstances(){
  val o=owner();val t=begin(o)
  try{rejected{claim(owner())};rejected{owner().command("read")};rejected{begin(owner())};rejected{owner().withControlState{}}}
  finally{complete(o,t)}
  claim(owner());rejected{begin(owner())}
 }
 @Test fun restoredDraftIsBoundBeforeUnlockAndSurvivesOwnerRecreation(){
  val o=owner();val t=begin(o)
  complete(o,t,JSONObject().put("id","restored").put("startedAt",1000).put("ended",false))
  val b=JSONObject(owner().command("read")).getJSONObject("binding")
  assertEquals("cycling",b.getString("purpose"));assertEquals("restored",b.getString("sessionId"));assertEquals("ACTIVE",b.getString("status"))
  rejected{claim(owner())}
 }
 @Test fun destroyedModuleAndWrongAcknowledgmentCannotReleaseUnknownCommit(){
  val o=owner();val t=begin(o,"old")
  try{
   MeasurementOwnership.closeModule("old")
   rejected{complete(o,t,module="new")};rejected{complete(o,"wrong",module="old")}
   rejected{claim(owner())};rejected{begin(owner(),"new")}
  }finally{complete(o,t,module="old")}
  rejected{begin(o,"old")}
 }
 @Test fun invalidDraftAcknowledgmentKeepsGateUntilVerifiedCompletion(){
  val o=owner();val t=begin(o)
  try{rejected{complete(o,t,JSONObject().put("id","").put("startedAt",1000).put("ended",false))};rejected{claim(owner())}}
  finally{complete(o,t)}
 }
 @Test fun runningAndCyclingRestoresUseTheSameLockAndPublishTheirOwnDestination(){
  val o=owner();val t=begin(o,purpose="running")
  try{rejected{begin(owner(),purpose="cycling")};rejected{claim(owner())}}
  finally{complete(o,t,JSONObject().put("id","restored-running").put("startedAt",1000).put("ended",false))}
  val b=JSONObject(owner().command("read")).getJSONObject("binding")
  assertEquals("running",b.getString("purpose"));assertEquals("runjourney.sqlite",b.getString("databaseKey"))
 }
 @Test fun endedDraftRemainsStoppingRatherThanStartingGps(){
  val o=owner();val t=begin(o);complete(o,t,JSONObject().put("id","ended").put("startedAt",1000).put("ended",true))
  assertEquals("STOPPING",JSONObject(owner().command("read")).getJSONObject("binding").getString("status"));rejected{claim(o)}
 }
}
