package app.runjourney.announcer

import android.content.Intent
import org.json.JSONObject
import android.os.Build
import android.Manifest
import android.content.pm.PackageManager
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class RunAnnouncerModule : Module() {
  private val maintenanceModuleId = java.util.UUID.randomUUID().toString()
  private val journalCaptures=DiagnosticCaptureRegistry { purpose,id -> DetectorJournalStorage.activity(purpose).stopFor(id) }
  private val diagnosticClocks=DiagnosticCaptureRegistry { purpose,token -> FinishClockService.cancelProbe(purpose,token) }
  private val finishPulse:()->Unit={sendEvent("finishClock",emptyMap<String,Any>())}
  private val ownershipWorker = java.util.concurrent.Executors.newSingleThreadExecutor()
  private fun openDiagnosticJournal(purpose:String):String {
    val context=requireNotNull(appContext.reactContext)
    val generation=checkNotNull(LegacyMeasurementControl.forPurpose<Long?>(context,purpose,null){LegacyMeasurementControl.generation(it)}){"OTHER_MEASUREMENT"}
    // Disk/key/reader work must never retain the GPS ownership monitor.
    val store=DetectorJournalStorage.activity(purpose)
    val id=store.open(context)
    val accepted=LegacyMeasurementControl.forPurpose(context,purpose,false,generation){journalCaptures.accept(purpose,id)}
    if(!accepted){store.stopFor(id);error("DIAGNOSTIC_OWNER_OR_MODULE_CHANGED")}
    return id
  }
  private fun offerDiagnosticJournal(purpose:String,captureId:String,payload:String):Boolean {
    val context=requireNotNull(appContext.reactContext)
    return LegacyMeasurementControl.forPurpose(context,purpose,false){state ->
      val owner=state.optJSONObject("binding")
      DetectorJournalStorage.activity(purpose).offerFor(captureId,payload,owner?.getString("sessionId"),owner?.getLong("generation"))
    }
  }
  private fun sensorNotificationsAllowed(purpose:String):Boolean {
    check(purpose in listOf("running","cycling"))
    val c=requireNotNull(appContext.reactContext)
    val channel=if(purpose=="running") "sensor-diagnostic-alerts-v36" else "sensor-diagnostic-cycling-alerts-v40"
    return SensorDiagnostics.allowed(c) && (Build.VERSION.SDK_INT < 33 || c.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED) &&
      c.getSystemService(android.app.NotificationManager::class.java).let { it.areNotificationsEnabled() && it.getNotificationChannel(channel)?.importance != android.app.NotificationManager.IMPORTANCE_NONE }
  }
  private fun setFinishClock(enabled: Boolean, purpose: String) {
    val context = requireNotNull(appContext.reactContext)
    LegacyMeasurementControl.forPurpose(context, purpose, Unit) { state ->
      val intent = LegacyMeasurementControl.stamp(Intent(context, FinishClockService::class.java), state)
        .putExtra("activityClockPurpose", purpose)
      if (enabled) {
        if (Build.VERSION.SDK_INT >= 26) context.startForegroundService(intent) else context.startService(intent)
      } else context.stopService(intent)
      Unit
    }
  }
  private fun controlNoise(action:String,runId:String,purpose:String):String =
    ActivityNoiseControl(requireNotNull(appContext.reactContext)) { appContext.currentActivity?.hasWindowFocus() == true }.control(action,runId,purpose)
  override fun definition() = ModuleDefinition {
    Name("RunAnnouncer")
    AsyncFunction("measurementOwnership") { action: String, payload: String, promise: Promise ->
      ownershipWorker.execute {
        try { promise.resolve(MeasurementOwnership(requireNotNull(appContext.reactContext)).command(action, payload)) }
        catch (error: Exception) { promise.reject("ERR_MEASUREMENT_OWNERSHIP", error.message?.takeIf { it.matches(Regex("OWNERSHIP_[A-Z_]+")) } ?: "OWNERSHIP_STORAGE_FAILED", null) }
      }
    }
    AsyncFunction("measurementMaintenance") { action: String, payload: String, promise: Promise ->
      ownershipWorker.execute {
        try { promise.resolve(MeasurementOwnership(requireNotNull(appContext.reactContext)).maintain(maintenanceModuleId, action, payload)) }
        catch (error: Exception) { promise.reject("ERR_MEASUREMENT_MAINTENANCE", error.message?.takeIf { it.matches(Regex("OWNERSHIP_[A-Z_]+")) } ?: "OWNERSHIP_STORAGE_FAILED", null) }
      }
    }
    Function("activityDiagnosticClock") { action:String,purpose:String,value:String ->
      val c=requireNotNull(appContext.reactContext)
      check(c.packageName=="app.runjourney.mobile.test"&&purpose in listOf("running","cycling")){"Test only"}
      if(action=="stop"){FinishClockService.cancelProbe(purpose,value);""}else{
        check(action=="start")
        checkNotNull(LegacyMeasurementControl.forPurpose<String?>(c,purpose,null){state ->
          check(state.isNull("binding")){"MEASUREMENT_BUSY"}
          val token=java.util.UUID.randomUUID().toString()
          check(FinishClockService.reserveProbe(purpose,token)){"CLOCK_BUSY"}
          try{
            c.startForegroundService(LegacyMeasurementControl.stamp(Intent(c,FinishClockService::class.java),state)
              .putExtra("previewMs",value.toLong().coerceIn(1,90000)).putExtra("journalProbe",true)
              .putExtra("activityClockPurpose",purpose).putExtra("diagnosticClockToken",token))
            check(diagnosticClocks.accept(purpose,token)){"DIAGNOSTIC_MODULE_CLOSED"};token
          }catch(error:Exception){FinishClockService.cancelProbe(purpose,token);throw error}
        }){"OTHER_MEASUREMENT"}
      }
    }
    Function("pacePeriodicVersion") { 1 }
    Function("pacePeriodicState") { runId: String, configKey: String ->
      PacePeriodicLedger(requireNotNull(appContext.reactContext)).state(runId, configKey)
    }
    Function("activitySensorVersion") { 1 }
    Function("activitySensorControl") { purpose:String,action:String,value:String ->
      SensorDiagnostics.forPurpose(purpose).control(requireNotNull(appContext.reactContext),action,value)
    }
    Function("activitySensorStats") { purpose:String -> SensorDiagnostics.forPurpose(purpose).stats(requireNotNull(appContext.reactContext)) }
    Function("activitySensorGps") { purpose:String,payload:String ->
      val c=requireNotNull(appContext.reactContext)
      LegacyMeasurementControl.forPurpose(c,purpose,Unit){SensorDiagnostics.forPurpose(purpose).gps(c,payload)}
    }
    AsyncFunction("activitySensorRead") { purpose:String -> SensorDiagnostics.forPurpose(purpose).read(requireNotNull(appContext.reactContext)) }
    AsyncFunction("activityDiagnosticAuditRead") { purpose:String,promise:Promise -> DiagnosticAudit.forPurpose(purpose).read(requireNotNull(appContext.reactContext),promise) }
    Function("activitySensorNotificationsAllowed") { purpose:String -> sensorNotificationsAllowed(purpose) }
    Function("sensorControl") { action: String, value: String ->
      LegacyMeasurementControl.run(requireNotNull(appContext.reactContext), false) { _ -> SensorDiagnostics.control(requireNotNull(appContext.reactContext), action, value)
      }
    }
    Function("sensorNotificationsAllowed") { sensorNotificationsAllowed("running") }
    Function("sensorStats") { SensorDiagnostics.stats(requireNotNull(appContext.reactContext)) }
    AsyncFunction("diagnosticAuditRead") { promise: Promise -> DiagnosticAudit.read(requireNotNull(appContext.reactContext), promise) }
    Function("sensorGps") { payload: String ->
      LegacyMeasurementControl.run(requireNotNull(appContext.reactContext), Unit) { _ -> SensorDiagnostics.gps(requireNotNull(appContext.reactContext), payload)
      }
    }
    AsyncFunction("sensorRead") { SensorDiagnostics.read(requireNotNull(appContext.reactContext)) }
    Events("finishClock")
    Function("paceAnnouncementBaseline") {
      requireNotNull(appContext.reactContext).getSharedPreferences(RunAnnouncerService.PREFS, 0)
        .getString("paceAnnouncementBaseline", "null") ?: "null"
    }
    Function("detectorJournalDeviceScreen") {
      val context=requireNotNull(appContext.reactContext)
      check(context.packageName=="app.runjourney.mobile.test") { "Test only" }
      context.getSystemService(android.os.PowerManager::class.java).isInteractive
    }
    Function("detectorJournalStats") { DetectorJournalStorage.stats(requireNotNull(appContext.reactContext)) }
    Function("detectorJournalDeviceClock") {
      LegacyMeasurementControl.run(requireNotNull(appContext.reactContext), Unit) { controlState ->
      val context=requireNotNull(appContext.reactContext)
      check(context.packageName=="app.runjourney.mobile.test") { "Test only" }
      check(!context.getSharedPreferences(RunAnnouncerService.PREFS,0).getBoolean("running",false)) { "Running" }
      context.startForegroundService(LegacyMeasurementControl.stamp(Intent(context,FinishClockService::class.java).putExtra("previewMs",90000L).putExtra("journalProbe",true), controlState))

      }
    }
    Function("activityJournalVersion") { 1 }
    AsyncFunction("activityJournalOpen") { purpose:String ->
      openDiagnosticJournal(purpose)
    }
    Function("activityJournalOffer") { purpose:String,captureId:String,payload:String ->
      offerDiagnosticJournal(purpose,captureId,payload)
    }
    Function("activityJournalStop") { purpose:String,captureId:String ->
      // Cleanup of an accepted capture must survive owner release/change. The
      // immutable purpose plus capture token cannot stop another capture.
      DetectorJournalStorage.activity(purpose).stopFor(captureId)
    }
    Function("activityJournalStats") { purpose:String -> DetectorJournalStorage.activity(purpose).stats(requireNotNull(appContext.reactContext)) }
    AsyncFunction("activityJournalRead") { action:String,purpose:String,value:String,offset:Int ->
      val context=requireNotNull(appContext.reactContext)
      val store=DetectorJournalStorage.activity(purpose)
      try { when(action) {
        "list" -> store.list(context)
        "read" -> store.read(context,value,offset)
        "openReader" -> store.openReader(context,value)
        "nextPage" -> store.nextPage(context,value)
        "closeReader" -> { store.closeReader(context,value); "{}" }
        else -> error("Diagnostic action")
      } } catch(_:Exception) { throw IllegalStateException("Diagnostic journal unavailable") }
    }
    AsyncFunction("detectorJournalOpen") {
      openDiagnosticJournal("running")
    }
    Function("detectorJournalOffer") { payload: String ->
      journalCaptures.capture("running")?.let{offerDiagnosticJournal("running",it,payload)}?:false
    }
    Function("detectorJournalStop") {
      journalCaptures.capture("running")?.let{DetectorJournalStorage.activity("running").stopFor(it)}
      Unit
    }
    AsyncFunction("detectorJournalList") { DetectorJournalStorage.list(requireNotNull(appContext.reactContext)) }
    AsyncFunction("detectorJournalRead") { id: String, offset: Int ->
      try { DetectorJournalStorage.read(requireNotNull(appContext.reactContext), id, offset) }
      catch (_: Exception) { throw IllegalStateException("Diagnostic journal unavailable") }
    }
    AsyncFunction("detectorJournalOpenReader") { id: String ->
      DetectorJournalStorage.openReader(requireNotNull(appContext.reactContext), id)
    }
    AsyncFunction("detectorJournalNextPage") { token: String ->
      try { DetectorJournalStorage.nextPage(requireNotNull(appContext.reactContext), token) }
      catch (_: Exception) { throw IllegalStateException("Diagnostic journal unavailable") }
    }
    AsyncFunction("detectorJournalCloseReader") { token: String ->
      DetectorJournalStorage.closeReader(requireNotNull(appContext.reactContext), token)
    }
    // Durable audio-only fence. No service start and no RUN/goal mutation.
    Function("finishGoalCues") { runId: String ->
      LegacyMeasurementControl.run(requireNotNull(appContext.reactContext), false) { _ ->
      GoalCueFence.finish(requireNotNull(appContext.reactContext),runId)

      }
    }
    Function("noiseControl") { action: String, runId: String -> controlNoise(action,runId,"running") }
    Function("activityNoiseControl") { action: String, runId: String, purpose: String -> controlNoise(action,runId,purpose) }
    Function("noiseDiagnostics") {
      mapOf("status" to NoiseState.status, "running" to NoiseState.running, "gain" to NoiseState.gain,
        "dbfs" to NoiseState.dbfs, "baselineDbfs" to NoiseState.baseline, "inputType" to NoiseState.inputType,
        "outputType" to NoiseState.outputType, "updatedAt" to NoiseState.updatedAt,
        "summary" to NoiseState.snapshot(requireNotNull(appContext.reactContext)).toString())
    }
    Function("appendDiagnostic") { payload: String ->
      VoiceLogStorage.append(requireNotNull(appContext.reactContext), payload, System.currentTimeMillis())
    }
    OnCreate { FinishClockService.pulse = finishPulse }
    OnDestroy {
      MeasurementOwnership.closeModule(maintenanceModuleId)
      ownershipWorker.shutdown()
      if(FinishClockService.pulse===finishPulse)FinishClockService.pulse = null
      journalCaptures.close()
      diagnosticClocks.close()
    }
    Function("previewFinishClock") { leaseMs: Double ->
      LegacyMeasurementControl.run(requireNotNull(appContext.reactContext), Unit) { controlState ->
      val context=requireNotNull(appContext.reactContext)
      check(context.packageName=="app.runjourney.mobile.test") { "Test only" }
      check(!context.getSharedPreferences(RunAnnouncerService.PREFS,0).getBoolean("running",false)) { "Running" }
      val intent=Intent(context,FinishClockService::class.java).putExtra("previewMs",leaseMs.toLong().coerceIn(1,30000))
      context.startForegroundService(LegacyMeasurementControl.stamp(intent, controlState))

      }
    }
    Function("finishClock") { enabled: Boolean -> setFinishClock(enabled, "running") }
    Function("activityFinishClock") { enabled: Boolean, purpose: String -> setFinishClock(enabled, purpose) }

    AsyncFunction("voiceLog") { limit: Int, promise: Promise ->
      VoiceLogStorage.read(requireNotNull(appContext.reactContext), limit, promise)
    }
    AsyncFunction("compactVoiceStats") { runId:String,promise:Promise -> VoiceLogStorage.compactStats(requireNotNull(appContext.reactContext),runId,promise) }
    AsyncFunction("compactVoicePage") { runId:String,offset:Double,end:Double,promise:Promise ->
      if(!offset.isFinite() || !end.isFinite() || offset<0 || end<0 || offset!=offset.toLong().toDouble() || end!=end.toLong().toDouble())promise.reject("COMPACT_RANGE","Invalid byte range",null)
      else VoiceLogStorage.compactPage(requireNotNull(appContext.reactContext),runId,offset.toLong(),end.toLong(),promise)
    }
    // Dispatch the tiny service intent directly; do not wait on the shared
    // async-module executor behind database/file work. Playback stays async.
    Function("activityMarkerVersion") { 1 }
    Function("activityMarkerControl") { purpose:String,action:String -> RunMarkerService.control(requireNotNull(appContext.reactContext),action,purpose) }
    Function("activityMarkerStats") { purpose:String -> RunMarkerService.stats(requireNotNull(appContext.reactContext),purpose) }
    AsyncFunction("activityMarkerRead") { purpose:String,promise:Promise -> RunMarkerService.read(requireNotNull(appContext.reactContext),promise,purpose) }
    Function("markerControl") { action: String ->
      RunMarkerService.control(requireNotNull(appContext.reactContext),action)
    }
    Function("markerStats") { RunMarkerService.stats(requireNotNull(appContext.reactContext)) }
    AsyncFunction("markerRead") { promise: Promise -> RunMarkerService.read(requireNotNull(appContext.reactContext), promise) }
    Function("activityVoiceVersion") { 1 }
    Function("finishActivityGoalCues") { runId: String, generation: Double ->
      val context = requireNotNull(appContext.reactContext)
      val allowed = try { generation.isFinite() && generation == generation.toLong().toDouble() &&
        MeasurementVoiceBinding.acceptsFence(JSONObject(MeasurementOwnership(context).command("read")), runId, generation.toLong()) }
        catch (_: Exception) { false }
      allowed && GoalCueFence.finish(context, runId)
    }
    Function("notifyBatch") { payload: String ->
      val context = requireNotNull(appContext.reactContext)
      val intent = Intent(context, RunAnnouncerService::class.java).setAction(RunAnnouncerService.ACTION_BATCH).putExtra("payload", payload)
      fun dispatch() { if (Build.VERSION.SDK_INT >= 26) context.startForegroundService(intent) else context.startService(intent) }
      if (JSONObject(payload).has("measurementGeneration")) dispatch()
      else LegacyMeasurementControl.run(context, Unit) { state ->
        LegacyMeasurementControl.stamp(intent, state); dispatch()
      }
      Unit
    }

    Function("updateWorkout") { key: String, message: String, expiresAt: Double, allowed: Boolean ->
      LegacyMeasurementControl.run(requireNotNull(appContext.reactContext), Unit) { controlState ->
      val context = requireNotNull(appContext.reactContext)
      val prefs = context.getSharedPreferences(RunAnnouncerService.PREFS, 0)
      prefs.edit().putBoolean("workoutAllowed", allowed).apply()
      if (allowed && message.isNotBlank() && expiresAt > System.currentTimeMillis() && prefs.getString("workoutKey", "") != key) {
        prefs.edit().putString("workoutKey", key).apply()
        val intent = Intent(context, RunAnnouncerService::class.java).apply {
          action = RunAnnouncerService.ACTION_WORKOUT
          putExtra("message", message)
          putExtra("expiresAt", expiresAt.toLong())
        }
        if (Build.VERSION.SDK_INT >= 26) context.startForegroundService(LegacyMeasurementControl.stamp(intent, controlState)) else context.startService(LegacyMeasurementControl.stamp(intent, controlState))
      }

      }
    }

    Function("start") { startedAtMs: Double, intervalMs: Double ->
      LegacyMeasurementControl.run(requireNotNull(appContext.reactContext), Unit) { controlState ->
      val context = requireNotNull(appContext.reactContext)
      val intent = Intent(context, RunAnnouncerService::class.java).apply {
        action = RunAnnouncerService.ACTION_START
        putExtra("startedAtMs", startedAtMs.toLong())
        putExtra("intervalMs", intervalMs.toLong())
      }
      if (Build.VERSION.SDK_INT >= 26) context.startForegroundService(LegacyMeasurementControl.stamp(intent, controlState)) else context.startService(LegacyMeasurementControl.stamp(intent, controlState))

      }
    }

    Function("updateClock") { activeMs: Double, paused: Boolean, confirmedActiveMs: Double ->
      LegacyMeasurementControl.run(requireNotNull(appContext.reactContext), Unit) { _ ->
      val context = requireNotNull(appContext.reactContext)
      context.getSharedPreferences(RunAnnouncerService.PREFS, 0).edit()
        .putLong("activeMs", activeMs.toLong()).putLong("clockUpdatedMs", System.currentTimeMillis())
        .putBoolean("paused", paused).putLong("confirmedActiveMs", confirmedActiveMs.toLong()).apply()

      }
    }
    Function("transition") { eventKey: String, message: String ->
      LegacyMeasurementControl.run(requireNotNull(appContext.reactContext), Unit) { controlState ->
      val context = requireNotNull(appContext.reactContext)
      val prefs = context.getSharedPreferences(RunAnnouncerService.PREFS, 0)
      val parts = eventKey.split(":")
      val runId = parts.first()
      val eventIndex = parts.getOrNull(1)?.toIntOrNull() ?: -1
      val lastIndex = if (prefs.getString("transitionRun", "") == runId) prefs.getInt("transitionIndex", -1) else -1
      if (eventIndex > lastIndex) {
        prefs.edit().putString("transitionRun", runId).putInt("transitionIndex", eventIndex).apply()
        val intent = Intent(context, RunAnnouncerService::class.java).apply {
          action = RunAnnouncerService.ACTION_TEST
          putExtra("message", message)
        }
        if (Build.VERSION.SDK_INT >= 26) context.startForegroundService(LegacyMeasurementControl.stamp(intent, controlState)) else context.startService(LegacyMeasurementControl.stamp(intent, controlState))
      }

      }
    }
    Function("updateDistance") { distanceMeters: Double ->
      LegacyMeasurementControl.run(requireNotNull(appContext.reactContext), Unit) { _ ->
      val context = requireNotNull(appContext.reactContext)
      context.getSharedPreferences(RunAnnouncerService.PREFS, 0).edit()
        .putFloat("distanceMeters", distanceMeters.toFloat()).apply()

      }
    }

    Function("updateAnnouncement") { intervalIndex: Int, message: String ->
      LegacyMeasurementControl.run(requireNotNull(appContext.reactContext), Unit) { _ ->
      val context = requireNotNull(appContext.reactContext)
      context.getSharedPreferences(RunAnnouncerService.PREFS, 0).edit()
        .putInt("messageInterval", intervalIndex).putString("message", message).apply()

      }
    }

    Function("diagnostics") {
      val prefs = requireNotNull(appContext.reactContext).getSharedPreferences(RunAnnouncerService.PREFS, 0)
      mapOf("running" to prefs.getBoolean("running", false), "transitionRun" to prefs.getString("transitionRun", ""),
        "transitionIndex" to prefs.getInt("transitionIndex", -1), "ttsStatus" to prefs.getString("ttsStatus", "UNKNOWN"),
        "ttsStartedAt" to prefs.getLong("ttsStartedAt", 0))
    }

    Function("test") { message: String ->
      LegacyMeasurementControl.run(requireNotNull(appContext.reactContext), Unit) { controlState ->
      val context = requireNotNull(appContext.reactContext)
      val intent = Intent(context, RunAnnouncerService::class.java).apply {
        action = RunAnnouncerService.ACTION_TEST
        putExtra("message", message)
      }
      if (Build.VERSION.SDK_INT >= 26) context.startForegroundService(LegacyMeasurementControl.stamp(intent, controlState)) else context.startService(LegacyMeasurementControl.stamp(intent, controlState))

      }
    }

    Function("stop") {
      LegacyMeasurementControl.run(requireNotNull(appContext.reactContext), Unit) { _ ->
      val context = requireNotNull(appContext.reactContext)
      context.getSharedPreferences(RunAnnouncerService.PREFS, 0).edit().putBoolean("running", false).putBoolean("workoutAllowed", false).apply()
      // Deliver termination through the queue so an already-started chime can
      // finish. This never waits for sound before saving the actual run.
      RunAnnouncerService.stopRunning?.invoke() ?: context.stopService(Intent(context, RunAnnouncerService::class.java))
      Unit

      }
    }
  }
}
