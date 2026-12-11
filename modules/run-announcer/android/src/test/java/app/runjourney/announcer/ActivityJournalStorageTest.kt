package app.runjourney.announcer

import android.content.ContextWrapper
import java.io.File
import java.nio.file.Files
import java.util.UUID
import javax.crypto.KeyGenerator
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk=[28])
class ActivityJournalStorageTest {
 private fun secret()=KeyGenerator.getInstance("AES").apply{init(256)}.generateKey()
 private fun fixture(test:(ContextWrapper,File)->Unit){
  val dir=Files.createTempDirectory("synthetic-activity-journal").toFile()
  val context=object:ContextWrapper(RuntimeEnvironment.getApplication()){
   override fun getPackageName()="app.runjourney.mobile.test"
   override fun getNoBackupFilesDir()=dir
  }
  try{test(context,dir)}finally{dir.deleteRecursively()}
 }
 private fun payload(seq:Int,kind:String,value:String)=JSONObject().put("seq",seq).put("kind",kind).put("data",value).toString()
 @Test fun sameIdUsesIndependentRootsKeysAndCursorCapabilities()=fixture{context,_->
  val rkey=secret();val ckey=secret()
  val r=DetectorJournalStorage.Store("running",{rkey});val c=DetectorJournalStorage.Store("cycling",{ckey})
  val id=UUID.randomUUID().toString()
  val rroot=r.root(context);val croot=c.root(context);assertNotEquals(rroot,croot)
  assertEquals("detector-journal-v1",rroot.name);assertEquals("detector-journal-cycling-v1",croot.name)
  for((root,key,text) in listOf(Triple(rroot,rkey,"running"),Triple(croot,ckey,"cycling"))){
   val journal=DetectorJournalStorage.Journal(root,id,key);journal.append(payload(0,"START",text),0,0);journal.append(payload(1,"END",text),1,1);journal.seal()
  }
  val before=File(rroot,id).walkTopDown().filter{it.isFile}.associate{it.name to it.readBytes().toList()}
  assertTrue(c.read(context,id,0).contains("cycling"));assertTrue(r.read(context,id,0).contains("running"))
  val ct=c.openReader(context,id)
  try{r.nextPage(context,ct);fail("cross-purpose cursor")}catch(_:Exception){}
  assertTrue(c.nextPage(context,ct).contains("cycling"))
  assertEquals(before,File(rroot,id).walkTopDown().filter{it.isFile}.associate{it.name to it.readBytes().toList()})
 }
 @Test fun totalCapacityIncludesBothActivityRootsWithoutDeletingEither()=fixture{context,_->
  val r=DetectorJournalStorage.Store("running",{secret()});val root=r.root(context)
  val retained=File(root,"retained").apply{writeBytes(ByteArray(2040){7})}
  val c=DetectorJournalStorage.Store("cycling",{secret()},2048)
  try{c.open(context);fail("capacity")}catch(_:Exception){}
  assertEquals(2040L,retained.length());assertTrue(retained.readBytes().all{it==7.toByte()})
 }
 @Test fun captureTokensAndOwnerGenerationsFenceDelayedInputAndCleanup()=fixture{context,_->
  val key=secret();val store=DetectorJournalStorage.Store("cycling",{key});val id=store.open(context)
  fun start(run:String)=JSONObject().put("seq",0).put("kind","START").put("data",JSONObject().put("run",JSONObject().put("id",run))).toString()
  assertFalse(store.offerFor("wrong",start("first"),"first",1L))
  assertFalse(store.offerFor(id,start("other"),"first",1L))
  assertTrue(store.offerFor(id,start("first"),"first",1L))
  assertFalse(store.offerFor(id,payload(1,"END","old"),"first",2L))
  store.stopFor("wrong")
  assertTrue(store.offerFor(id,payload(1,"END","first"),"first",1L));store.stopFor(id)
  assertTrue(JSONObject(store.read(context,id,0)).getBoolean("storageComplete"))
  val next=store.open(context);store.stopFor(id)
  assertTrue(store.offerFor(next,start("second"),"second",2L));assertTrue(store.offerFor(next,payload(1,"END","second"),"second",2L));store.stopFor(next)
  assertTrue(JSONObject(store.read(context,next,0)).getBoolean("storageComplete"))
 }
 @Test fun unsupportedPurposeFailsBeforeRootSelection(){
  try{DetectorJournalStorage.activity("unknown");fail("kind")}catch(_:IllegalStateException){}
  try{DetectorJournalStorage.Store("unknown");fail("kind")}catch(_:IllegalArgumentException){}
 }
}
