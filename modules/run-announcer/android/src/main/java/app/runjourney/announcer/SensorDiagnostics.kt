package app.runjourney.announcer

import android.content.Context
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.hardware.*
import android.os.*
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import org.json.JSONObject
import org.json.JSONArray
import java.io.*
import java.security.KeyStore
import java.util.UUID
import java.util.concurrent.ArrayBlockingQueue
import java.util.concurrent.ThreadPoolExecutor
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicLong
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey

/** Diagnostic-only actor. Values never enter detector/SQLite/audio; lifecycle feedback is Test-only. */
internal object SensorDiagnostics : SensorDiagnosticEngine("running") {
  private val cycling by lazy { SensorDiagnosticEngine("cycling") }
  fun forPurpose(purpose:String):SensorDiagnosticEngine = when(purpose){"running"->this;"cycling"->cycling;else->error("Diagnostic purpose")}
}
internal open class SensorDiagnosticEngine(private val purpose:String) : SensorEventListener {
  init { require(purpose in listOf("running","cycling")) }
  companion object { private const val PACKAGE = "app.runjourney.mobile.test" }
  private val alias get()=if(purpose=="running") "RunJourney.Test.SensorDiagnostics.v1" else "RunJourney.Test.SensorDiagnostics.Cycling.v40"
  private val storageName get()=if(purpose=="running") "sensor-diagnostic-v1" else "sensor-diagnostic-cycling-v1"
  private val alertChannel get()=if(purpose=="running") "sensor-diagnostic-alerts-v36" else "sensor-diagnostic-cycling-alerts-v40"
  private val alertId get()=if(purpose=="running") 6036 else 6040
  private val auditStore get()=DiagnosticAudit.forPurpose(purpose)
  private val thread = HandlerThread("sensor-diagnostic-events").apply { start() }
  private val handler = Handler(thread.looper)
  private val worker = ThreadPoolExecutor(1, 1, 0, TimeUnit.MILLISECONDS, ArrayBlockingQueue(256))
  private val pendingBytes = AtomicLong()
  @Volatile private var state = "OFF"
  @Volatile private var failure = ""
  @Volatile private var runId = ""
  @Volatile private var mode = ""
  private var context: Context? = null
  private var initialized = false
  private var restoredSummary: JSONObject? = null
  private var registered = false
  private var registeredAtNs = 0L
  @Volatile private var lastAccelReceived = 0L
  @Volatile private var lastGyroReceived = 0L
  private var noSamplesNext = false
  private var simulateNoSamples = false
  private val readiness = SensorReadiness()
  @Volatile private var warning = ""
  @Volatile private var endReason = ""
  @Volatile private var gpsStatus = "UNKNOWN"
  private fun feedback(c:Context,kind:String,id:String,run:String,capture:String,details:JSONObject=JSONObject()) {
    val copy=JSONObject(details.toString())
    // Never acquire the global ownership monitor while holding an actor monitor.
    handler.post { DiagnosticFeedback.emit(c,kind,id,run,capture,copy,purpose) }
  }
  private fun audit(event: String, data: JSONObject = JSONObject(), seal: Boolean = false) {
    context?.let { auditStore.record(it, event, runId, session, data.put("sensorState", state).put("markerSessionId", RunMarkerService.activeSessionId(purpose)), seal) }
  }
  private fun changed(reason: String, summary: JSONObject? = null) {
    context?.let { auditStore.checkpoint(it, state, runId, session, reason, summary?.toString() ?: "") }
    audit("SENSOR_STATE", JSONObject().put("reason", reason))
  }
  @Synchronized private fun initialize(c: Context) {
    if (initialized || !allowed(c)) return
    initialized = true; context = c.applicationContext
    val saved = c.getSharedPreferences(auditStore.preferencesName, 0)
    if (saved.getString("sensorState", "") in listOf("ARMED", "STARTING", "RECORDING", "CLOSING")) {
      runId = saved.getString("runId", "") ?: ""; session = saved.getString("session", "") ?: ""
      state = "INCOMPLETE"; failure = "PROCESS_RESTARTED"; endReason = failure
      warn("診断の準備・採取状態が再起動で失われました。今回のRUNの採取成立を確認してください。")
      changed(failure)
      feedback(c, "SENSOR_STOPPED", "sensor-stopped", runId, session, JSONObject().put("reason", failure))
    } else if (saved.getString("sensorState", "") in listOf("SEALED", "INCOMPLETE", "UNAVAILABLE")) {
      // A stopped/failed capture remains stopped/failed after process recreation.
      // Restore only aggregate state, never restart listeners or load raw samples.
      try {
        val value = SensorSavedState.decode(saved.getString("sensorState", ""), saved.getString("summary", ""))
        if (value != null) {
          restoredSummary = value; state = value.getString("state")
          runId = value.optString("runId"); session = value.optString("sessionId")
          mode = value.optString("mode"); endReason = value.optString("endReason", value.optString("reason"))
          warning = value.optString("warning"); failure = value.optString("failure")
          cached = snapshot().toString()
        }
      } catch (_: Exception) { /* No historical summary: current acquisition remains OFF, not successful. */ }
    }
  }
  fun markerFailure(c: Context, reason: String) {
    if (!allowed(c)) return
    initialize(c)
    handler.post { warn("マーカーの受付・保存が停止しました（" + reason + "）。通常RUNは継続します。") }
  }
  private fun warn(text: String) {
    warning = text
    val c = context ?: return
    audit("DIAGNOSTIC_WARNING", JSONObject().put("message", text))
    try {
      val nm = c.getSystemService(NotificationManager::class.java)
      nm.createNotificationChannel(NotificationChannel(alertChannel, "Test診断の警告", NotificationManager.IMPORTANCE_DEFAULT).apply {
        setSound(null, null); enableVibration(false)
      })
      val intent = android.content.Intent(android.content.Intent.ACTION_VIEW, android.net.Uri.parse(if(purpose=="running") "runjourney://sensor-diagnostics" else "runjourney://cycling/sensor-diagnostics")).setPackage(c.packageName)
      val pending = android.app.PendingIntent.getActivity(c, alertId, intent, android.app.PendingIntent.FLAG_UPDATE_CURRENT or android.app.PendingIntent.FLAG_IMMUTABLE)
      nm.notify(alertId, Notification.Builder(c, alertChannel).setSmallIcon(c.applicationInfo.icon)
        .setContentTitle("Test診断を確認してください").setContentText(text).setStyle(Notification.BigTextStyle().bigText(text))
        .setContentIntent(pending).setAutoCancel(false).build())
    } catch (_: Exception) { /* Persistent screen warning remains; never interrupt normal RUN. */ }
  }
  private var manager: SensorManager? = null
  private var log: SensorJournal? = null // writer thread only
  @Volatile private var writerFailed = false
  @Volatile private var failNextWrite = false
  private var position = ""
  private var sensorsEnabled = true
  private var session = ""
  private var captureStarted = 0L
  private var deadline = 0L
  private var gpsCount = 0L
  private var missingGpsClock = 0L
  private var maxClockRoundTrip = 0L
  private var labelCount = 0
  private var lastGpsMono = 0L
  private var gpsReversals = 0L
  private var maxEpochResidualMs = 0.0
  private var maxAnchorUncertaintyMs = 0.0
  private var cpuStarted = 0L
  private var sampleWritten = 0L // writer thread only
  @Volatile private var maxWriteMs = 0.0
  @Volatile private var maxSyncMs = 0.0
  @Volatile private var storedBytes = 0L
  private var ticks = 0
  private val timings = mutableMapOf<Int, SensorTiming>()
  private val buffers = mutableMapOf<Int, ByteArrayOutputStream>()
  private val blockCounts = mutableMapOf<Int, Int>()
  private val blockStarted = mutableMapOf<Int, Long>()
  private val conditions = listOf("STILL", "LEG_SWING", "BOUNCE", "WALK", "RUNNING_UTURN", "RUNNING_UTURN", "WALK", "BOUNCE", "LEG_SWING", "STILL")
  fun allowed(c: Context) = c.packageName == PACKAGE
  fun associatedRunId() = runId
  fun busy() = state in listOf("STARTING", "RECORDING", "CLOSING")
  fun associatedSessionId() = session
  fun recording() = state == "RECORDING" && mode == "RUN" && sensorsEnabled &&
    SystemClock.elapsedRealtime() - lastAccelReceived <= 10_000 && SystemClock.elapsedRealtime() - lastGyroReceived <= 10_000
  private fun clockPatch(): Boolean = try {
    Class.forName("expo.modules.location.records.LocationResponse").declaredFields.any { it.name == "diagnosticElapsedNanos" }
  } catch (_: Exception) { false }
  private fun root(c: Context) = File(c.noBackupFilesDir, storageName)
  private fun key(create: Boolean): SecretKey {
    val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
    (store.getKey(alias, null) as? SecretKey)?.let { return it }
    check(create) { "NO_KEY" }
    return KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore").apply {
      init(KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
        .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
        .setRandomizedEncryptionRequired(true).build())
    }.generateKey()
  }
  fun control(c: Context, action: String, value: String): Boolean = LegacyMeasurementControl.forPurpose(c, purpose, false) { controlAccepted(c, action, value) }
  @Synchronized private fun controlAccepted(c: Context, action: String, value: String): Boolean {
    if (!allowed(c)) return false
    initialize(c)
    if (action == "gpsStatus") { gpsStatus = value; return true }
    if (action == "testNoSamplesNext") { if (state != "ARMED") return false; noSamplesNext = true; audit("TEST_NO_SAMPLES_ARMED"); return true }
    if (action in listOf("arm", "armMetrics")) {
      if (state in listOf("STARTING", "RECORDING", "CLOSING")) return false
      if (value !in listOf("WAIST_POUCH", "POCKET", "HAND", "ARM", "OTHER")) return false
      if (!clockPatch()) { failure = "GPS_CLOCK_PATCH_UNAVAILABLE"; state = "UNAVAILABLE"; changed(failure); return false }
      restoredSummary = null
      sensorsEnabled = action == "arm"; position = value; state = "ARMED"; failure = ""; warning = ""; endReason = ""
      runId = ""; session = UUID.randomUUID().toString(); noSamplesNext = false
      c.getSystemService(NotificationManager::class.java).cancel(alertId)
      val armedSession = session
      cached = JSONObject().put("state", "ARMED").put("displayState", "ARMED").put("sessionId", armedSession).toString()
      handler.post { if (state == "ARMED" && session == armedSession) {
        readiness.reset(); timings.clear(); lastAccelReceived = 0; lastGyroReceived = 0; labelCount = 0
        cached = snapshot().toString()
      } }
      changed("ARMED_SET"); return true
    }
    // Accepted cleanup belongs to the captured diagnostic session, not the next
    // measurement owner. It must still release the old sensors after RUN STOP.
    if (action == "off") { if (state == "ARMED") { state = "OFF"; changed("USER_DISARMED") } else { val endingSession = session; handler.post { if (session == endingSession) finish("USER_ENDED", true) } }; return true }
    if (action == "begin") { LegacyMeasurementControl.postForPurpose(c, purpose, handler) post@{
      if (runId == value && state in listOf("STARTING", "RECORDING", "CLOSING", "SEALED", "INCOMPLETE")) return@post
      if (runId != value) restoredSummary = null
      runId = value; audit("RUN_START")
      if (state == "ARMED") begin(c.applicationContext, value, "RUN", 95 * 60_000L)
      else { audit("SENSOR_BEGIN_REJECTED", JSONObject().put("reason", "NOT_ARMED"))
        if (RunMarkerService.protocolActive(purpose)) {
          state = "INCOMPLETE"; failure = "NOT_ARMED_AT_RUN_START"; endReason = failure; changed(failure)
          warn("センサー診断が開始できませんでした。5条件マーカーは受付不可です。通常RUNは継続します。")
          feedback(c, "SENSOR_STOPPED", "sensor-stopped", runId, session, JSONObject().put("reason", failure))
        } }
    }; return true }
    // Foreground desk collection, not a RUN and not a screen-OFF guarantee.
    if (action == "bench") {
      if (state in listOf("STARTING", "RECORDING", "CLOSING")) return false
      sensorsEnabled = true; position = "DESK"; state = "ARMED"; session = UUID.randomUUID().toString(); warning = ""; changed("DESK_ARMED")
      LegacyMeasurementControl.postForPurpose(c, purpose, handler) post@{ begin(c.applicationContext, "bench-" + UUID.randomUUID(), "DESK", 60_000L) }; return true
    }
    if (action == "endRun") { val endingSession = session; handler.post { if (session == endingSession && runId == value) { audit("RUN_END", seal = true); finish("RUN_FINISH", true) } }; return true }
    if (action == "gpsEnded") { val endingSession = session; handler.post { if (session == endingSession && mode == "RUN" && runId == value) finish("GPS_DIAGNOSTIC_ENDED", true) }; return true }
    if (action == "gpsFailed") { val endingSession = session; handler.post { if (session == endingSession && mode == "RUN" && runId == value) finish("GPS_DIAGNOSTIC_FAILED", false) }; return true }
    if (action == "testWriteFailure") {
      if (state != "RECORDING") return false
      failNextWrite = true; return true
    }
    return false
  }
  @Synchronized private fun begin(c: Context, id: String, captureMode: String, limitMs: Long) {
    if (state != "ARMED" || id.isBlank()) return
    restoredSummary = null
    state = "STARTING"; context = c; runId = id; mode = captureMode; failure = ""; writerFailed = false; failNextWrite = false
    registered = false; lastAccelReceived = 0; lastGyroReceived = 0; readiness.reset(); simulateNoSamples = noSamplesNext; noSamplesNext = false
    endReason = ""; changed("SENSOR_BEGIN_REQUEST")
    if (session.isBlank()) session = UUID.randomUUID().toString()
    gpsCount = 0; missingGpsClock = 0; labelCount = 0; captureStarted = SystemClock.elapsedRealtime()
    lastGpsMono = 0; gpsReversals = 0; maxClockRoundTrip = 0; sampleWritten = 0; maxWriteMs = 0.0
    maxEpochResidualMs = 0.0; maxAnchorUncertaintyMs = 0.0; cpuStarted = android.os.Process.getElapsedCpuTime(); maxSyncMs = 0.0; ticks = 0; storedBytes = 0
    timings.clear(); buffers.clear(); blockCounts.clear(); blockStarted.clear()
    if (!SensorCaptureLease.acquire(purpose,session)) { failure="SENSOR_RESOURCE_BUSY";finish("SENSOR_RESOURCE_BUSY",false);return }
    manager = c.getSystemService(SensorManager::class.java)
    val sensors = listOf(1, 4).map { manager?.getDefaultSensor(it) }
    if (sensorsEnabled && sensors.any { it == null }) { failure = "SENSOR_MISSING"; finish("SENSOR_MISSING", false); return }
    val metadata = JSONArray(sensors.filterNotNull().map { sensor -> JSONObject().put("type", sensor.type).put("name", sensor.name)
      .put("vendor", sensor.vendor).put("unit", if (sensor.type == 1) "m/s2_gravity_included" else "rad/s")
      .put("minDelayUs", sensor.minDelay).put("fifoMax", sensor.fifoMaxEventCount).put("fifoReserved", sensor.fifoReservedEventCount)
      .put("powerMaReported", sensor.power.toDouble()).put("wakeUp", sensor.isWakeUpSensor) })
    val startingSession = session
    handler.postDelayed({ if (session == startingSession && state == "STARTING") finish("START_OR_FIRST_SAMPLE_TIMEOUT", false) }, 10_000)
    val file = File(root(c), "$session.sdiag")
    val start = stamp().apply { if(purpose!="running")put("activity",purpose) }.put("schema", 1).put("runId", id).put("mode", mode).put("position", position)
      .put("sensors", metadata).put("requestedHz", if (sensorsEnabled) 25 else 0).put("reportLatencyUs", if (sensorsEnabled) 1_000_000 else 0)
      .put("algorithmApplied", false).put("clockBasis", "ANDROID_ELAPSED_REALTIME_NANOS")
      .put("sensorsEnabled", sensorsEnabled)
      .put("processCpuStartMs", cpuStarted).put("battery", battery())
    worker.execute {
      try {
        check(c.filesDir.usableSpace >= 100L * 1024 * 1024) { "LOW_STORAGE" }
        log = SensorJournal(file, key(true),totalUsage={
          listOf("sensor-diagnostic-v1","sensor-diagnostic-cycling-v1").sumOf { name -> File(c.noBackupFilesDir,name).listFiles()?.sumOf { it.length() } ?: 0L }
        }); log!!.json("START", start); log!!.sync(); storedBytes = file.length()
        c.getSharedPreferences(storageName, 0).edit().putString("last", file.name).apply()
        handler.post {
          if (state != "STARTING") { finish("START_CANCELLED", false); return@post }
          captureStarted = SystemClock.elapsedRealtime(); deadline = captureStarted + limitMs
          json("CAPTURE_BEGIN", stamp())
          registeredAtNs=SystemClock.elapsedRealtimeNanos()
          for (sensor in if (sensorsEnabled) sensors else emptyList()) {
            timings[sensor!!.type] = SensorTiming()
            if (manager?.registerListener(this, sensor, 40_000, 1_000_000, handler) != true) {
              finish("REGISTER_FAILED", false); return@post
            }
          }
          registered = true; audit("NATIVE_REGISTER_SUCCEEDED", JSONObject().put("types", if (sensorsEnabled) "1,4" else "METRICS_ONLY"))
          if (!sensorsEnabled) { state = "RECORDING"; changed("METRICS_RECORDING_NO_SENSORS") }
          handler.post(tick)
        }
      } catch (e: Exception) { failure = e.javaClass.simpleName + ":" + (e.message ?: ""); writerFailed = true; handler.post { finish("START_FAILED", false) } }
    }
  }
  private fun stamp(): JSONObject {
    val before = SystemClock.elapsedRealtimeNanos(); val wall = System.currentTimeMillis(); val after = SystemClock.elapsedRealtimeNanos()
    return JSONObject().put("wallMs", wall).put("elapsedBeforeNs", before.toString()).put("elapsedAfterNs", after.toString())
  }
  private fun offer(kind: String, payload: ByteArray, sampleCount: Int = 0) {
    val queuedAt = SystemClock.elapsedRealtime()
    if (pendingBytes.addAndGet(payload.size.toLong()) > 512 * 1024) { pendingBytes.addAndGet(-payload.size.toLong()); finish("QUEUE_CAPACITY", false); return }
    try { worker.execute {
      try {
        if (!writerFailed) {
          if (failNextWrite) { failNextWrite = false; throw IOException("SYNTHETIC_WRITE_FAILURE") }
          check(SystemClock.elapsedRealtime() - queuedAt <= 10_000) { "WRITER_LAG" }
          val before = SystemClock.elapsedRealtimeNanos()
          log!!.append(kind, payload); sampleWritten += sampleCount
          storedBytes = log!!.file.length()
          maxWriteMs = maxOf(maxWriteMs, (SystemClock.elapsedRealtimeNanos() - before) / 1e6)
        }
      } catch (e: Exception) { writerFailed = true; failure = e.javaClass.simpleName + ":" + (e.message ?: ""); handler.post { finish("WRITE_FAILED", false) } }
      finally { pendingBytes.addAndGet(-payload.size.toLong()) }
    } } catch (_: java.util.concurrent.RejectedExecutionException) {
      pendingBytes.addAndGet(-payload.size.toLong()); finish("QUEUE_CAPACITY", false)
    }
  }
  private fun json(kind: String, data: JSONObject) = offer(kind, data.toString().toByteArray(Charsets.UTF_8))
  override fun onSensorChanged(event: SensorEvent) {
    if (state !in listOf("STARTING", "RECORDING") || !registered || simulateNoSamples) return
    if(event.timestamp < registeredAtNs)return
    val received = SystemClock.elapsedRealtimeNanos(); val type = event.sensor.type
    if (type == 1) lastAccelReceived = SystemClock.elapsedRealtime() else if (type == 4) lastGyroReceived = SystemClock.elapsedRealtime()
    if (readiness.receive(type, SystemClock.elapsedRealtime())) audit("FIRST_SENSOR_SAMPLE", JSONObject().put("sensorType", type))
    if (state == "STARTING" && readiness.ready()) {
      state = "RECORDING"; changed("ACTUAL_SAMPLES_CONFIRMED")
      if (mode == "RUN") context?.let { feedback(it, "SENSOR_STARTED", "sensor-started", runId, session) }
    }
    timings[type]?.observe(event.timestamp, received)
    val buffer = buffers.getOrPut(type) { ByteArrayOutputStream() }
    DataOutputStream(buffer).apply { writeLong(event.timestamp); writeLong(received); writeFloat(event.values[0]); writeFloat(event.values[1]); writeFloat(event.values[2]); writeInt(event.accuracy) }
    blockCounts[type] = (blockCounts[type] ?: 0) + 1
    blockStarted.putIfAbsent(type, received)
    if (received - blockStarted.getValue(type) >= 1_000_000_000 || blockCounts.getValue(type) >= 1024) flush(type)
  }
  override fun onAccuracyChanged(sensor: Sensor?, accuracy: Int) { /* Per-sample accuracy is retained. */ }
  private fun flush(type: Int) {
    val count = blockCounts[type] ?: 0; if (count == 0) return
    val bytes = ByteArrayOutputStream(); DataOutputStream(bytes).use { it.writeInt(type); it.writeInt(count); it.write(buffers.getValue(type).toByteArray()) }
    buffers.remove(type); blockCounts.remove(type); blockStarted.remove(type)
    offer("SAMPLES", bytes.toByteArray(), count)
  }
  private val tick = object : Runnable {
    override fun run() {
      if (state !in listOf("STARTING", "RECORDING")) return
      val now = SystemClock.elapsedRealtime()
      if (sensorsEnabled && state == "STARTING" && now - captureStarted >= 10_000) { finish("NO_SAMPLES_TIMEOUT", false); return }
      if (sensorsEnabled && readiness.stale(now)) { finish("SAMPLES_STALE", false); return }
      if (SystemClock.elapsedRealtime() >= deadline) { finish("CAPTURE_LIMIT", true); return }
      for (type in listOf(1, 4)) flush(type)
      if (Build.VERSION.SDK_INT >= 29 && (context?.getSystemService(PowerManager::class.java)?.currentThermalStatus ?: 0) >= PowerManager.THERMAL_STATUS_SEVERE) { finish("THERMAL_LIMIT", true); return }
      if (ticks++ % 5 == 0) {
        val currentBattery = battery()
        if (currentBattery.optInt("level", -1) in 0..15) { finish("LOW_BATTERY", true); return }
        json("HEALTH", snapshot().put("clock", stamp()).put("processCpuMs", android.os.Process.getElapsedCpuTime() - cpuStarted)
          .put("pssKb", Debug.getPss()).put("battery", currentBattery))
      }
      try { worker.execute { try { if (!writerFailed) { val start = SystemClock.elapsedRealtimeNanos(); log?.sync(); maxSyncMs = maxOf(maxSyncMs, (SystemClock.elapsedRealtimeNanos() - start) / 1e6) } } catch (_: Exception) { writerFailed = true; handler.post { finish("SYNC_FAILED", false) } } } }
      catch (_: java.util.concurrent.RejectedExecutionException) { finish("QUEUE_CAPACITY", false) }
      handler.postDelayed(this, 2000)
    }
  }
  fun gps(c: Context, payload: String) {
    if (!allowed(c)) return
    initialize(c) // A cold headless GPS callback must also expose lost ARMED/RECORDING state.
    if (state !in listOf("STARTING", "RECORDING")) return
    val received = SystemClock.elapsedRealtimeNanos()
    val gpsSession=session
    // The bridge never blocks normal GPS ingestion waiting for the diagnostic actor.
    handler.post {
      if (state != "RECORDING" || session!=gpsSession) return@post
      try {
        val data = JSONObject(payload); if (data.getString("runId") != runId) return@post
        val mono = data.optString("fixElapsedNs").toLongOrNull()
        val serialized = data.optString("serializedElapsedNs").toLongOrNull()
        if (mono == null || serialized == null || mono > serialized || serialized > received) {
          missingGpsClock++; finish("GPS_CLOCK_INVALID", false); return@post
        }
        if (lastGpsMono > 0 && mono <= lastGpsMono) gpsReversals++
        lastGpsMono = mono; gpsCount++
        data.put("bridgeReceivedElapsedNs", received.toString())
        val clock = stamp()
        val before = clock.getString("elapsedBeforeNs").toLong(); val after = clock.getString("elapsedAfterNs").toLong()
        val residual = (data.getDouble("epochMs") - mono / 1e6) - (clock.getLong("wallMs") - (before / 2.0 + after / 2.0) / 1e6)
        maxEpochResidualMs = maxOf(maxEpochResidualMs, kotlin.math.abs(residual))
        maxAnchorUncertaintyMs = maxOf(maxAnchorUncertaintyMs, (after - before) / 2e6 + .5)
        data.put("epochResidualMs", residual).put("anchor", clock)
        maxClockRoundTrip = maxOf(maxClockRoundTrip, received - serialized)
        json("GPS", data)
      } catch (_: Exception) { missingGpsClock++; finish("GPS_CLOCK_INVALID", false) }
    }
  }
  /** Independent experimental interval labels, never STOP/RESUME detector commands. */
  @Synchronized fun marker(c: Context, data: JSONObject) {
    if (!allowed(c)) return
    val copy = JSONObject(data.toString())
    // Identity belongs to the saved press, never to the capture current at delivery.
    val labelSession=copy.optString("sensorSessionId")
    val labelRun=copy.optString("runId")
    fun reject(reason:String) {
      auditStore.record(c,"LABEL_REJECTED",labelRun,labelSession,JSONObject(copy.toString())
        .put("reason",reason).put("sensorState",state))
    }
    if(labelSession.isBlank() || labelRun.isBlank() || session!=labelSession || runId!=labelRun) {
      reject("MARKER_IDENTITY_MISMATCH"); return
    }
    if (state != "RECORDING" || mode != "RUN") { reject("SENSOR_NOT_RECORDING"); return }
    handler.post {
      synchronized(this) {
        if (session!=labelSession || runId!=labelRun || state != "RECORDING" || mode!="RUN" || labelCount >= conditions.size * 2) {
          reject("STATE_CHANGED_OR_COMPLETE"); return@synchronized
        }
        val trial = labelCount / 2
        copy.put("trial", trial + 1).put("condition", conditions[trial]).put("boundary", if (labelCount % 2 == 0) "BEGIN" else "END")
          .put("physicalTruth", "USER_REPORTED_WITH_REACTION_AND_BLUETOOTH_UNCERTAINTY")
        labelCount++; json("LABEL", copy); audit("LABEL_QUEUED", JSONObject().put("markerIndex", copy.optInt("markerIndex")).put("boundary", copy.getString("boundary")))
      }
    }
  }
  private fun snapshot(): JSONObject {
    restoredSummary?.let { stored ->
      if (state in listOf("SEALED", "INCOMPLETE", "UNAVAILABLE")) {
        val copy = SensorSavedState.snapshot(stored, SystemClock.elapsedRealtime(), System.currentTimeMillis())
          .put("warning", warning).put("failure", failure).put("endReason", endReason)
          .put("auditFailure", auditStore.failure).put("auditEventsWritten", auditStore.written)
        return copy
      }
    }
    return JSONObject().put("state", state).put("mode", mode).put("runId", runId)
    .put("displayState", if (!sensorsEnabled && state == "RECORDING") "METRICS_ONLY（センサーOFF）" else when(state) { "SEALED" -> "STOPPED"; "INCOMPLETE", "UNAVAILABLE" -> "FAILED"; "CLOSING" -> "STOPPED"; else -> state })
    .put("sessionId", session).put("warning", warning).put("endReason", endReason).put("registered", registered)
    .put("gpsDiagnosticState", gpsStatus).put("sampleConfirmed", readiness.ready())
    .put("accelLastReceivedAgoMs", readiness.age(1, SystemClock.elapsedRealtime()) ?: JSONObject.NULL)
    .put("gyroLastReceivedAgoMs", readiness.age(4, SystemClock.elapsedRealtime()) ?: JSONObject.NULL)
    .put("auditFailure", auditStore.failure).put("auditEventsWritten", auditStore.written).put("auditMaxWriteMs", auditStore.maxWriteMs)
    .put("position", position).put("failure", failure).put("sensorsEnabled", sensorsEnabled).put("requestedHz", if (sensorsEnabled) 25 else 0).put("gpsLinks", gpsCount)
    .put("missingGpsClock", missingGpsClock).put("gpsTimestampReversals", gpsReversals)
    .put("maxSerializeToBridgeMs", maxClockRoundTrip / 1e6).put("labelBoundaries", labelCount)
    .put("maxGpsEpochResidualMs", maxEpochResidualMs).put("maxWallAnchorUncertaintyMs", maxAnchorUncertaintyMs)
    .put("pendingBytes", pendingBytes.get()).put("maxFrameWriteMs", maxWriteMs).put("maxFsyncMs", maxSyncMs)
    .put("storedBytes", storedBytes).put("sessionLimitBytes", 16 * 1024 * 1024)
    .put("accel", timings[1]?.json(SystemClock.elapsedRealtimeNanos(), captureStarted * 1_000_000) ?: JSONObject.NULL)
    .put("gyro", timings[4]?.json(SystemClock.elapsedRealtimeNanos(), captureStarted * 1_000_000) ?: JSONObject.NULL)
    .put("clockPatch", clockPatch()).put("nextCondition", conditions.getOrNull(labelCount / 2) ?: "COMPLETE")
  }
  fun stats(c: Context): String {
    if (!allowed(c)) return "{\"state\":\"UNAVAILABLE\"}"
    initialize(c)
    // UI is a bounded asynchronous snapshot: no sensor/raw samples cross to JS.
    return cached.also { handler.post { cached = snapshot().toString() } }
  }
  @Volatile private var cached = "{\"state\":\"OFF\"}"
  private fun battery(): JSONObject {
    val c = context ?: return JSONObject()
    val intent = c.registerReceiver(null, android.content.IntentFilter(android.content.Intent.ACTION_BATTERY_CHANGED))
    val charge = c.getSystemService(BatteryManager::class.java).getIntProperty(BatteryManager.BATTERY_PROPERTY_CHARGE_COUNTER)
    val level = intent?.getIntExtra(BatteryManager.EXTRA_LEVEL, -1) ?: -1
    val scale = intent?.getIntExtra(BatteryManager.EXTRA_SCALE, -1) ?: -1
    return JSONObject().put("chargeCounterUah", if (charge != Int.MIN_VALUE) charge else JSONObject.NULL)
      .put("level", if (level >= 0 && scale > 0) level * 100.0 / scale else JSONObject.NULL)
      .put("temperatureDeciC", if (intent?.hasExtra(BatteryManager.EXTRA_TEMPERATURE) == true) intent.getIntExtra(BatteryManager.EXTRA_TEMPERATURE, 0) else JSONObject.NULL)
      .put("plugged", if (intent?.hasExtra(BatteryManager.EXTRA_PLUGGED) == true) intent.getIntExtra(BatteryManager.EXTRA_PLUGGED, 0) else JSONObject.NULL)
  }
  @Synchronized private fun finish(reason: String, complete: Boolean) {
    if (state !in listOf("STARTING", "RECORDING")) return
    val finishingSession=session
    state = "CLOSING"; endReason = reason; registered = false; manager?.unregisterListener(this); handler.removeCallbacks(tick)
    changed(reason)
    if (mode == "RUN" && reason != "RUN_FINISH") {
      warn("センサー診断が終了しました（" + reason + "）。5条件マーカーは受付不可です。通常RUNは継続します。")
      context?.let { feedback(it, "SENSOR_STOPPED", "sensor-stopped", runId, session, JSONObject().put("reason", reason)) }
    }
    for (type in listOf(1, 4)) flush(type)
    val final = snapshot().put("reason", reason).put("complete", complete && missingGpsClock == 0L)
      .put("labelProtocolComplete", labelCount == conditions.size * 2)
      .put("processCpuMs", android.os.Process.getElapsedCpuTime() - cpuStarted).put("battery", battery())
      .put("clock", stamp()).put("accelReceiptElapsedMs", lastAccelReceived).put("gyroReceiptElapsedMs", lastGyroReceived).put("captureElapsedMs", SystemClock.elapsedRealtime() - captureStarted)
    // Reserved queue slot is not guaranteed; retry sealing after queued frames drain.
    fun seal() {
      try { worker.execute {
        var sealed = false
        try {
          final.put("sampleCount", sampleWritten).put("complete", final.getBoolean("complete") && !writerFailed)
          log?.json("END", final); log?.close(); log = null
          sealed = final.getBoolean("complete")
        } catch (_: Exception) { try { log?.close() } catch (_: Exception) { }; log = null }
        // Keep CLOSING until the actor applies the entire completion. A new arm
        // cannot interleave between state, cached counts and durable checkpoint.
        handler.post { synchronized(this@SensorDiagnosticEngine) {
          SensorCaptureLease.release(purpose,finishingSession)
          state = if (sealed) "SEALED" else "INCOMPLETE"
          cached = final.put("state", state).put("displayState", if (sealed) "STOPPED" else "FAILED").toString()
          changed(if (sealed) "SENSOR_SEALED" else "SENSOR_FAILED", final)
          audit("SENSOR_END", JSONObject().put("reason", reason).put("complete", sealed), true)
        } }
      } } catch (_: java.util.concurrent.RejectedExecutionException) { handler.postDelayed({ seal() }, 50) }
    }
    seal()
  }
  fun read(c: Context): String {
    check(allowed(c)); check(state !in listOf("STARTING", "RECORDING", "CLOSING")) { "BUSY" }
    val name = c.getSharedPreferences(storageName, 0).getString("last", "") ?: ""
    check(name.matches(Regex("[0-9a-f-]{36}\\.sdiag"))) { "NO_RECORD" }
    val verified = SensorJournal.verify(File(root(c), name), key(false))
    val recordedRun = verified.getJSONArray("events").getJSONObject(0).getJSONObject("data").optString("runId")
    check(runId.isBlank() || recordedRun == runId) { "NO_RECORD_FOR_CURRENT_RUN" }
    return verified.put("recordRunId", recordedRun).put("matchesKnownRun", if (runId.isBlank()) JSONObject.NULL else true).toString()
  }
}
