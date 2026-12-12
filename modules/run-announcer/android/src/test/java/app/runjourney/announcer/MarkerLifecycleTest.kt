package app.runjourney.announcer

import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28])
class MarkerLifecycleTest {
  private fun exercise(replaced:Boolean){
    val service=Robolectric.buildService(RunMarkerService::class.java).create().get()
    val old=MarkerSessionState("running","old").apply{state="RECORDING";ready=true;alive=true;count=7}
    val next=if(replaced)MarkerSessionState("running","new").apply{state="RECORDING";ready=true;alive=true;count=7}else old
    val reserved=RunMarkerService::class.java.getDeclaredField("reserved").apply{isAccessible=true}
    @Suppress("UNCHECKED_CAST") val states=RunMarkerService::class.java.getDeclaredField("states").apply{isAccessible=true}.get(null) as MutableMap<String,MarkerSessionState>
    RunMarkerService::class.java.getDeclaredField("ownStatus").apply{isAccessible=true}.set(service,old)
    RunMarkerService::class.java.getDeclaredField("recording").apply{isAccessible=true}.set(service,"old")
    reserved.set(null,next);states["running"]=next
    try{
      service.onDestroy()
      assertEquals(7,next.count);assertEquals(if(replaced)"RECORDING" else "INTERRUPTED",next.state)
      assertEquals(replaced,next.ready);assertEquals(replaced,next.alive)
      assertEquals("INTERRUPTED",old.state) // never pretend the destroyed capture sealed
    }finally{reserved.set(null,null);states["running"]=MarkerSessionState("running")}
  }
  @Test fun lateOldServiceDestructionCannotCancelNewSession() = exercise(true)
  @Test fun currentServiceLossIsInterruptedAndDoesNotPretendToSeal() = exercise(false)
}
