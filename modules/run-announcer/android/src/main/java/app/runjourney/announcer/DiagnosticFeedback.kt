package app.runjourney.announcer

import android.content.Context
import android.content.Intent
import android.os.SystemClock
import org.json.JSONObject

/** Fire-and-forget speech cannot undo, reject or block marker/sensor storage. */
internal object DiagnosticFeedback {
  fun emit(c: Context, kind: String, id: String, runId: String, session: String, details: JSONObject = JSONObject(), purpose:String="running") {
    if (c.packageName != "app.runjourney.mobile.test" || runId.isBlank() || session.isBlank()) return
    val message = DiagnosticFeedbackPolicy.message(kind)
    if (message.isBlank()) return
    try {
      val now = System.currentTimeMillis()
      val voiceRun=if(purpose=="cycling") "cycling:$runId" else runId
      val data = JSONObject(details.toString()).put("runId", voiceRun).put("sensorSessionId", session)
        .put("feedbackKind", kind).put("generatedElapsedMs", SystemClock.elapsedRealtime())
      val n = JSONObject().put("id", if(purpose=="running") "diagnostic:$session:$id" else "diagnostic:$purpose:$session:$id").put("type", DiagnosticFeedbackPolicy.TYPE)
        .put("message", message).put("priority", DiagnosticFeedbackPolicy.PRIORITY)
        .put("generatedAt", now).put("expiresAt", Long.MAX_VALUE).put("data", data)
      DiagnosticAudit.forPurpose(purpose).record(c, "FEEDBACK_GENERATED", runId, session, JSONObject(n.toString()))
      val sent=LegacyMeasurementControl.forPurpose(c,purpose,false) { state ->
        c.startForegroundService(LegacyMeasurementControl.stamp(Intent(c, RunAnnouncerService::class.java),state)
          .setAction(RunAnnouncerService.ACTION_DIAGNOSTIC_FEEDBACK).putExtra("payload", n.toString()).putExtra("diagnosticPurpose",purpose))
        true
      }
      if(!sent)DiagnosticAudit.forPurpose(purpose).record(c,"FEEDBACK_DELIVERY_REJECTED",runId,session,JSONObject().put("reason","OTHER_MEASUREMENT_OR_UNCERTAIN_OWNER").put("feedbackKind",kind))
    } catch (e: Exception) {
      DiagnosticAudit.forPurpose(purpose).record(c, "FEEDBACK_DELIVERY_FAILED", runId, session, JSONObject().put("feedbackKind", kind).put("reason", e.javaClass.simpleName))
    }
  }
}
