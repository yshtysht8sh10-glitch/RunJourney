package app.runjourney.announcer
import android.content.Intent
import android.os.Looper
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk=[28])
class DiagnosticClockScopeTest {
 @Test fun wrongPurposeAndOldPreviewCannotStopAnUpgradedRunClock(){
  assertTrue(FinishClockService.reserveProbe("cycling","ticket"))
  val service=Robolectric.buildService(FinishClockService::class.java).create().get()
  try{
   service.onStartCommand(Intent().putExtra("activityClockPurpose","cycling").putExtra("diagnosticClockToken","ticket").putExtra("previewMs",30000L),0,1)
   FinishClockService.cancelProbe("running","ticket");shadowOf(Looper.getMainLooper()).idle();assertFalse(shadowOf(service).isStoppedBySelf)
   service.onStartCommand(Intent().putExtra("activityClockPurpose","cycling"),0,2)
   FinishClockService.cancelProbe("cycling","ticket");shadowOf(Looper.getMainLooper()).idle();assertFalse(shadowOf(service).isStoppedBySelf)
  }finally{service.onDestroy()}
 }
 @Test fun cancelledPendingTicketCannotLaterStartAnOrphanPreview(){
  assertTrue(FinishClockService.reserveProbe("cycling","late"));FinishClockService.cancelProbe("cycling","late")
  val service=Robolectric.buildService(FinishClockService::class.java).create().get()
  try{service.onStartCommand(Intent().putExtra("activityClockPurpose","cycling").putExtra("diagnosticClockToken","late").putExtra("previewMs",30000L),0,1);assertTrue(shadowOf(service).isStoppedBySelf)}finally{service.onDestroy()}
 }
}
