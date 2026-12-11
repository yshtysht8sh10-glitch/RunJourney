package app.runjourney.announcer

import android.Manifest
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Handler
import android.os.Looper

/** One microphone implementation; only resource identity differs by profile. */
internal class ActivityNoiseControl(private val context:Context,private val visible:()->Boolean) {
  fun control(action:String,runId:String,purpose:String):String {
    return LegacyMeasurementControl.forPurpose(context, purpose, "OTHER_MEASUREMENT") { controlState ->
      // A previous sport's bounded microphone outro may outlive its owner.
      val resourcePurpose=if(NoiseState.measurementRunId.startsWith("cycling:")) "cycling" else "running"
      if(NoiseState.running && resourcePurpose != purpose && action != "start") return@forPurpose "OTHER_MEASUREMENT"
      val binding=controlState.optJSONObject("binding")
      if (purpose == "cycling" && action == "preview" && binding != null) return@forPurpose "MEASUREMENT_ACTIVE"
      if (purpose == "cycling" && action == "start" && (binding == null || runId != "cycling:" + binding.optString("sessionId"))) return@forPurpose "MEASUREMENT_BINDING"
      val preferences = context.getSharedPreferences(RunAnnouncerService.PREFS, 0)
      // Existing v20 users may already have the JS setting ON without this new audit preference.
      if (action == "start" || action == "preview") preferences.edit().putBoolean("noiseConfigured", true).apply()
      if (action == "enable") {
        preferences.edit().putBoolean("noiseUserStopped", false).putBoolean("noiseConfigured", true).apply(); "READY"
      } else if (action == "pause") {
        // A lifecycle/voice pause must not impersonate the user's microphone STOP.
        context.stopService(Intent(context, NoiseMonitorService::class.java)); "PAUSED"
      } else if (action == "stop") {
        preferences.edit().putBoolean("noiseUserStopped", true).putBoolean("noiseConfigured", false).apply()
        context.stopService(Intent(context, NoiseMonitorService::class.java)); "OFF"
      } else if (action == "finish") {
        // Only shorten an already-running lease; never start a microphone from background.
        if (NoiseState.running || NoiseState.status == "STARTING") context.startService(LegacyMeasurementControl.stamp(Intent(context, NoiseMonitorService::class.java).setAction("FINISH"), controlState).putExtra("activityNoisePurpose",purpose))
        "FINISHING"
      } else if (action == "start" && preferences.getBoolean("noiseUserStopped", false)) "USER_STOPPED"
      else if (context.checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) "PERMISSION_DENIED"
      else if (!visible()) "VISIBLE_ACTIVITY_REQUIRED"
      else try {
        NoiseState.status = "STARTING"
        if (action == "preview") preferences.edit().putBoolean("noiseUserStopped", false).apply()
        val intent = Intent(context, NoiseMonitorService::class.java).putExtra("runId", runId)
          .putExtra("leaseMs", if (action == "preview") 20000L else 21600000L)
        context.startForegroundService(LegacyMeasurementControl.stamp(intent, controlState).putExtra("activityNoisePurpose",purpose))
        if (action == "preview") Handler(Looper.getMainLooper()).postDelayed({
          val speech = Intent(context, RunAnnouncerService::class.java).setAction(RunAnnouncerService.ACTION_TEST)
            .putExtra("message", "騒音に合わせた音量のテストです。周囲が騒がしくなると案内の音量を少し上げ、静かになるとゆっくり戻します。音量は端末の設定が上限です。")
          try { LegacyMeasurementControl.run(context, Unit, LegacyMeasurementControl.generation(controlState)) { context.startForegroundService(LegacyMeasurementControl.stamp(speech, controlState)); Unit } } catch (_: Exception) { NoiseState.audit(context, "PREVIEW_VOICE_START_FAILED", runId) }
        }, 2500)
        "STARTING"
      } catch (_: Exception) { NoiseState.audit(context, "START_RESTRICTED", runId); "START_RESTRICTED" }

    }
  }
}
