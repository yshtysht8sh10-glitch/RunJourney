package app.runjourney.announcer
import org.junit.Assert.*
import org.junit.Test
class DiagnosticCaptureRegistryTest {
 @Test fun destroyAndLateOpenOnlyCloseOwnedTokens(){
  val stopped=mutableListOf<Pair<String,String>>();val old=DiagnosticCaptureRegistry{p,id->stopped.add(p to id)}
  assertTrue(old.accept("running","r1"));assertTrue(old.accept("cycling","c1"));old.close();old.close()
  assertEquals(listOf("running" to "r1","cycling" to "c1"),stopped)
  assertFalse(old.accept("cycling","late"));assertEquals("cycling" to "late",stopped.last());assertNull(old.capture("cycling"))
 }
 @Test fun oldCleanupCannotStopReplacementCapture(){
  var active="old";val stop:(String,String)->Unit={_,id->if(active==id)active=""}
  val old=DiagnosticCaptureRegistry(stop);old.accept("cycling","old")
  active="new";val next=DiagnosticCaptureRegistry(stop);next.accept("cycling","new")
  old.close();assertEquals("new",active);next.close();assertEquals("",active)
 }
}
