package app.runjourney.announcer

import android.app.*
import android.content.Context
import android.content.Intent
import android.media.*
import android.media.session.MediaSession
import android.media.session.PlaybackState
import android.os.*
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.view.KeyEvent
import app.runjourney.markerprobe.MarkerKeys
import org.json.JSONObject
import java.io.File
import java.security.KeyStore
import java.util.UUID
import java.util.concurrent.ArrayBlockingQueue
import java.util.concurrent.ThreadPoolExecutor
import java.util.concurrent.TimeUnit
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import expo.modules.kotlin.Promise

/** Explicit Test-only sidecar, started/stopped by the user, never by GPS/detector state. */
class RunMarkerService : Service() {
  companion object {
    private const val PACKAGE = "app.runjourney.mobile.test"
    private val worker = ThreadPoolExecutor(1, 1, 0, TimeUnit.MILLISECONDS, ArrayBlockingQueue(64))
    private val reservationLock=Any()
    private val states=mutableMapOf("running" to MarkerSessionState("running"),"cycling" to MarkerSessionState("cycling"))
    private var reserved:MarkerSessionState?=null
    internal fun stateFor(purpose:String):MarkerSessionState=synchronized(reservationLock){states[purpose]?:error("Diagnostic purpose")}
    private fun test(c:Context)=c.packageName==PACKAGE
    private fun busy(s:MarkerSessionState)=s.state in listOf("STARTING","RECORDING","CLOSING")
    fun protocolActive(purpose:String="running")=stateFor(purpose).let{it.mode=="protocol"&&it.state in listOf("STARTING","RECORDING")}
    fun activeSessionId(purpose:String="running")=stateFor(purpose).let{if(busy(it))it.token else ""}
    fun lastSessionId(purpose:String="running")=stateFor(purpose).token
    fun active(purpose:String="running")=busy(stateFor(purpose))
    private fun acceptanceReason(s:MarkerSessionState):String {
      val sensor=SensorDiagnostics.forPurpose(s.purpose)
      if(s.mode=="protocol"&&s.boundSensorSession.isNotBlank()&&s.boundSensorSession!=sensor.associatedSessionId())return "SENSOR_SESSION_CHANGED"
      return MarkerAcceptance.reason(s.state,s.ready,s.mode=="protocol",sensor.recording(),s.count)
    }
    fun control(c:Context,action:String,purpose:String="running"):Boolean {
      if(!test(c)||action !in listOf("trial","field","protocol","off","testAckFailure"))return false
      stateFor(purpose) // validate before filesystem/service selection
      if(action=="off")return dispatchControl(c,action,purpose,null)
      return LegacyMeasurementControl.forPurpose(c,purpose,false){owner->dispatchControl(c,action,purpose,owner)}
    }
    private fun dispatchControl(c:Context,action:String,purpose:String,owner:JSONObject?):Boolean=synchronized(reservationLock){
      val previous=stateFor(purpose)
      if(action=="testAckFailure"){
        if(!protocolActive(purpose)||!previous.ready)return@synchronized false
        previous.failNextAck=true
        DiagnosticAudit.forPurpose(purpose).record(c,"TEST_MARKER_ACK_FAILURE_ARMED",SensorDiagnostics.forPurpose(purpose).associatedRunId(),previous.token)
        return@synchronized true
      }
      val target=if(action=="off") {
        if(reserved!==previous||previous.state !in listOf("STARTING","RECORDING"))return@synchronized true
        previous
      }else{
        if(reserved!=null)return@synchronized false
        MarkerSessionState(purpose,UUID.randomUUID().toString()).also{
          it.state="STARTING";it.mode=action;it.controlGeneration=LegacyMeasurementControl.generation(requireNotNull(owner));it.unbound=owner.isNull("binding")
          states[purpose]=it;reserved=it
        }
      }
      val intent=Intent(c,RunMarkerService::class.java).putExtra("action",action).putExtra("markerPurpose",purpose).putExtra("markerToken",target.token)
      try{c.startForegroundService(intent);true}catch(_:Exception){
        if(action!="off"&&reserved===target){reserved=null;states[purpose]=previous}
        false
      }
    }
    fun stats(c:Context,purpose:String="running"):String {
      if(!test(c))return JSONObject().put("state","UNAVAILABLE").toString()
      val s=stateFor(purpose)
      return JSONObject().put("state",s.state).put("count",s.count).put("mode",s.mode).put("lastLabel",s.lastLabel)
        .put("received",s.received).put("rejected",s.rejected.get()).put("lastResult",s.lastResult)
        .put("accepting",acceptanceReason(s)=="ACCEPTING").put("acceptanceReason",acceptanceReason(s)).put("sessionId",s.token)
        .put("lastReceivedAt",s.lastAt).put("failure",s.failure).put("endReason",s.endReason).put("ready",s.ready).put("physicalPressTimeMeasured",false).toString()
    }
    private fun prefs(purpose:String)=if(purpose=="running")"runjourney-markers" else "runjourney-cycling-markers-v40"
    private fun root(c:Context,purpose:String)=File(c.noBackupFilesDir,if(purpose=="running")"run-markers-v1" else "run-markers-cycling-v1")
    private fun totalUsed(c:Context)=listOf("running","cycling").sumOf{root(c,it).listFiles()?.sumOf{file->file.length()}?:0L}
    private fun key(purpose:String):SecretKey {
      val alias=if(purpose=="running")"RunJourney.Test.RunMarkers.v1" else "RunJourney.Test.RunMarkers.Cycling.v40"
      val store=KeyStore.getInstance("AndroidKeyStore").apply{load(null)}
      (store.getKey(alias,null) as? SecretKey)?.let{return it}
      return KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES,"AndroidKeyStore").apply{
        init(KeyGenParameterSpec.Builder(alias,KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
          .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).setRandomizedEncryptionRequired(true).build())
      }.generateKey()
    }
    fun read(c:Context,promise:Promise,purpose:String="running"){
      if(!test(c)){promise.reject("TEST_ONLY","Test only",null);return}
      stateFor(purpose)
      try{worker.execute{try{
        val name=c.getSharedPreferences(prefs(purpose),0).getString("last","")?:""
        check(name.matches(Regex("[0-9a-f-]{36}\\.jsonl"))){"No marker recording"}
        promise.resolve(MarkerLog.read(File(root(c,purpose),name),key(purpose)).toString())
      }catch(e:Exception){promise.reject("MARKER_READ",e.message,e)}}}catch(e:Exception){promise.reject("MARKER_BUSY",e.message,e)}
    }
  }
  private var ownStatus:MarkerSessionState?=null
  private val own get()=requireNotNull(ownStatus)
  private val diagnosticPurpose get()=own.purpose
  private val activeToken get()=own.token
  private val rejected get()=own.rejected
  private var state:String
    get()=own.state
    set(value){own.state=value}
  private var count:Int
    get()=own.count
    set(value){own.count=value}
  private var received:Int
    get()=own.received
    set(value){own.received=value}
  private var lastResult:String
    get()=own.lastResult
    set(value){own.lastResult=value}
  private var mode:String
    get()=own.mode
    set(value){own.mode=value}
  private var lastLabel:String
    get()=own.lastLabel
    set(value){own.lastLabel=value}
  private var lastAt:Long
    get()=own.lastAt
    set(value){own.lastAt=value}
  private var failure:String
    get()=own.failure
    set(value){own.failure=value}
  private var endReason:String
    get()=own.endReason
    set(value){own.endReason=value}
  private var ready:Boolean
    get()=own.ready
    set(value){own.ready=value}
  private var alive:Boolean
    get()=own.alive
    set(value){own.alive=value}
  private var failNextAck:Boolean
    get()=own.failNextAck
    set(value){own.failNextAck=value}
  private val handler = Handler(Looper.getMainLooper())
  private val keys = MarkerKeys()
  private var session: MediaSession? = null
  private var player: MediaPlayer? = null
  private var lock: PowerManager.WakeLock? = null
  private var log: MarkerLog? = null
  private var recording = ""
  private var sessionMode = ""
  private var sessionCount = 0
  @Volatile private var destroyed = false
  private fun audit(event: String, data: JSONObject = JSONObject(), seal: Boolean = false) {
    val run=if(event=="MARKER_START") "" else own.boundRunId.ifBlank{if(owns())SensorDiagnostics.forPurpose(diagnosticPurpose).associatedRunId() else ""}
    val sensor=own.boundSensorSession.ifBlank{if(owns())SensorDiagnostics.forPurpose(diagnosticPurpose).associatedSessionId() else ""}
    DiagnosticAudit.forPurpose(diagnosticPurpose).record(applicationContext,event,run,recording,data.put("sensorSessionId",sensor),seal)
  }
  private fun owns() = !destroyed && ownStatus!=null && synchronized(reservationLock){reserved===ownStatus} && recording == activeToken
  private fun feedback(kind: String, identity: String, data: JSONObject = JSONObject()) {
    if (sessionMode != "protocol" || !owns()) return
    DiagnosticFeedback.emit(applicationContext, kind, "$recording:$identity",
      data.optString("runId", SensorDiagnostics.forPurpose(diagnosticPurpose).associatedRunId()),
      data.optString("sensorSessionId", SensorDiagnostics.forPurpose(diagnosticPurpose).associatedSessionId()),
      JSONObject(data.toString()).put("markerSessionId", recording),diagnosticPurpose)
  }
  override fun onCreate() { super.onCreate() }
  private fun bluetoothOutput(device: AudioDeviceInfo) = device.isSink && device.type in listOf(
    AudioDeviceInfo.TYPE_BLUETOOTH_A2DP, AudioDeviceInfo.TYPE_BLUETOOTH_SCO, AudioDeviceInfo.TYPE_BLE_HEADSET)
  private val routeMonitor by lazy { MarkerRouteMonitor(
    { task, delay -> handler.postDelayed(task, delay); Unit }, { handler.removeCallbacks(it) },
    { owns() && state in listOf("STARTING", "RECORDING") },
    { getSystemService(AudioManager::class.java).getDevices(AudioManager.GET_DEVICES_OUTPUTS).any { bluetoothOutput(it) } },
    { reason ->
      audit("MARKER_ROUTE_CHECK", JSONObject().put("reason", reason))
      if (reason != "BLUETOOTH_OUTPUT_REMAINS") close(reason)
    }) }
  private val routeWatch = object : AudioDeviceCallback() {
    override fun onAudioDevicesRemoved(devices: Array<out AudioDeviceInfo>) {
      routeMonitor.removed(devices.any { bluetoothOutput(it) })
    }
  }
  private fun stamp() = JSONObject().put("wall", System.currentTimeMillis()).put("elapsed", SystemClock.elapsedRealtime())
    .put("uptime", SystemClock.uptimeMillis())
  private var acceptedControlStart = false
  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    val purpose=intent?.getStringExtra("markerPurpose")?:"running"
    val token=intent?.getStringExtra("markerToken")?:""
    val target=synchronized(reservationLock){reserved?.takeIf{it.purpose==purpose&&it.token==token}}
    if(target==null){if(!acceptedControlStart)stopSelf(startId);return START_NOT_STICKY}
    if(intent?.getStringExtra("action")=="off"){
      if(ownStatus==null)ownStatus=target
      if(ownStatus===target){alive=true;onAcceptedStartCommand(intent,flags,startId)}
      return START_NOT_STICKY
    }
    var admitted=false
    val result=LegacyMeasurementControl.forPurpose(this,purpose,START_NOT_STICKY){owner->
      val generation=LegacyMeasurementControl.generation(owner)
      if(!target.acceptsGeneration(generation,!owner.isNull("binding")))START_NOT_STICKY
      else{admitted=true;ownStatus=target;alive=true;onAcceptedStartCommand(intent,flags,startId)}
    }
    if(!admitted){synchronized(reservationLock){if(reserved===target){target.state="FAILED";target.failure="OWNER_CHANGED_BEFORE_SERVICE_START";reserved=null}};if(!acceptedControlStart)stopSelf(startId)}
    return result
  }
  private fun onAcceptedStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    acceptedControlStart = true
    if (!test(this)) { stopSelf(); return START_NOT_STICKY }
    getSystemService(NotificationManager::class.java).createNotificationChannel(NotificationChannel("run-markers", "実停止マーカー（Test）", NotificationManager.IMPORTANCE_LOW))
    startForeground(6073, Notification.Builder(this, "run-markers").setSmallIcon(applicationInfo.icon)
      .setContentTitle(if (intent?.getStringExtra("action") == "protocol") "試験区間マーカーを記録中" else "実停止マーカーを記録中")
      .setContentText(if (intent?.getStringExtra("action") == "protocol") "区間の開始/終了を記録。歩行・Uターンでは止まりません" else "ボタン1回で停止/再開を交互に記録。RUNのタイマーは変更しません").setOngoing(true).build())
    if (intent?.getStringExtra("action") == "off") { close("USER_ENDED"); return START_NOT_STICKY }
    if (recording.isNotEmpty()) return START_NOT_STICKY
    mode = intent?.getStringExtra("action") ?: "trial"
    sessionMode = mode
    if (mode !in listOf("trial", "field", "protocol")) { stopSelf(); return START_NOT_STICKY }
    state = "STARTING"; count = 0; rejected.set(0); received = 0; lastResult = "PREPARING"; lastLabel = ""; lastAt = 0; failure = ""; endReason = ""; ready = false; failNextAck = false
    recording = activeToken
    audit("MARKER_START", data = JSONObject().put("mode", mode))
    val token = recording
    lock = getSystemService(PowerManager::class.java).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "RunJourney:MarkerPoC")
      .apply { acquire(if (mode == "trial") 910000 else 10810000) }
    try { worker.execute {
      try {
        val root = root(this,diagnosticPurpose)
        check(totalUsed(this) < 10_000_000) { "Marker total capacity" }
        val file = File(root, "$token.jsonl")
        log = MarkerLog(file, key(diagnosticPurpose),totalUsage={totalUsed(this)}).also { it.append("START", stamp().apply{if(diagnosticPurpose!="running")put("activity",diagnosticPurpose)}.put("mode", sessionMode).put("simulation", sessionMode == "trial")
          .put("association", "independent session; match to RUN by time after recording")
          .put("labelSource", "USER_BUTTON_NOT_GPS").put("physicalPressTimeMeasured", false)) }
        getSharedPreferences(prefs(diagnosticPurpose), 0).edit().putString("last", file.name).commit()
        handler.post { if (owns() && recording == token && state == "STARTING") { state = "RECORDING"; activate() } }
      } catch (e: Exception) { fail(e) }
    } } catch (e: Exception) { fail(e) }
    handler.postDelayed({ if (recording == token) close(if (mode == "trial") "TRIAL_TIMEOUT" else "LIMIT_3_HOURS") },
      if (mode == "trial") 900000 else 10800000)
    return START_NOT_STICKY
  }
  private fun fail(e: Exception) {
    if (!owns()) return
    lastResult = "SAVE_OR_SERVICE_FAILED"
    audit("MARKER_FAILED", data = JSONObject().put("reason", e.javaClass.simpleName))
    failure = e.javaClass.simpleName + ":" + (e.message ?: "")
    SensorDiagnostics.forPurpose(diagnosticPurpose).markerFailure(applicationContext, e.javaClass.simpleName)
    feedback("MARKER_FAILED", "service-failed", JSONObject().put("reason", e.javaClass.simpleName))
    state = "FAILED"; handler.post { if (owns()) stopSelf() }
  }
  private fun activate() {
    getSystemService(AudioManager::class.java).registerAudioDeviceCallback(routeWatch, handler)
    session = MediaSession(this, "RunJourney-Test-Field-Markers").apply {
      setFlags(MediaSession.FLAG_HANDLES_MEDIA_BUTTONS or MediaSession.FLAG_HANDLES_TRANSPORT_CONTROLS)
      setCallback(object : MediaSession.Callback() {
        override fun onMediaButtonEvent(intent: Intent): Boolean {
          @Suppress("DEPRECATION") val event = intent.getParcelableExtra<KeyEvent>(Intent.EXTRA_KEY_EVENT) ?: return false
          val relevant = event.keyCode in listOf(KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE, KeyEvent.KEYCODE_MEDIA_PLAY, KeyEvent.KEYCODE_MEDIA_PAUSE, KeyEvent.KEYCODE_HEADSETHOOK)
          val decision = keys.admit(relevant, event.action, event.repeatCount, event.deviceId, event.downTime)
          val data = stamp().put("source", "KEY").put("keyCode", event.keyCode).put("action", event.action)
            .put("mediaSessionResult", decision).put("mediaSessionHandled", relevant)
            .put("keyEventTimeAvailable", event.eventTime > 0).put("keyEventUptime", if (event.eventTime > 0) event.eventTime else JSONObject.NULL)
          audit("MEDIA_SESSION_EVENT", data = data)
          if (event.action == KeyEvent.ACTION_DOWN) marker(data, decision)
          return relevant
        }
        override fun onPlay() { marker(stamp().put("source", "TRANSPORT_PLAY").put("keyEventTimeAvailable", false)) }
        override fun onPause() { marker(stamp().put("source", "TRANSPORT_PAUSE").put("keyEventTimeAvailable", false)) }
      }, handler)
      setPlaybackState(PlaybackState.Builder().setActions(PlaybackState.ACTION_PLAY_PAUSE or PlaybackState.ACTION_PLAY or PlaybackState.ACTION_PAUSE)
        .setState(PlaybackState.STATE_PAUSED, 0, 0f).build()); isActive = true
    }
    // A single real activation cue establishes the normal local playback session.
    // No audio focus, silent track or permanent fake PLAYING state.
    try {
      player = MediaPlayer().also { p ->
        p.setAudioAttributes(AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ASSISTANCE_NAVIGATION_GUIDANCE).setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build())
        resources.openRawResourceFd(R.raw.run_notice).use { fd -> p.setDataSource(fd.fileDescriptor, fd.startOffset, fd.length) }
        fun completed(success: Boolean) { if (player === p) { p.release(); player = null; session?.setPlaybackState(PlaybackState.Builder()
          .setActions(PlaybackState.ACTION_PLAY_PAUSE or PlaybackState.ACTION_PLAY or PlaybackState.ACTION_PAUSE).setState(PlaybackState.STATE_PAUSED, 0, 0f).build())
          if (success) ready = true else fail(IllegalStateException("ACTIVATION_CUE_FAILED")) } }
        p.setOnCompletionListener { completed(true) }; p.setOnErrorListener { _, _, _ -> completed(false); true }
        p.prepare(); p.start()
        session?.setPlaybackState(PlaybackState.Builder().setActions(PlaybackState.ACTION_PLAY_PAUSE or PlaybackState.ACTION_PLAY or PlaybackState.ACTION_PAUSE)
          .setState(PlaybackState.STATE_PLAYING, 0, 1f).build())
        handler.postDelayed({ completed(false) }, 2000)
      }
    } catch (e: Exception) { fail(e) }
  }
  private fun marker(data: JSONObject, mediaDecision: String = "ACCEPTED") {
    if(!owns()){audit("MARKER_STALE_CALLBACK",JSONObject(data.toString()).put("reason","SESSION_REPLACED_OR_DESTROYED"));return}
    received++; lastAt = data.getLong("wall")
    data.put("runId", SensorDiagnostics.forPurpose(diagnosticPurpose).associatedRunId()).put("sensorSessionId", SensorDiagnostics.forPurpose(diagnosticPurpose).associatedSessionId())
      .put("markerSessionId", recording).put("receivedCount", received)
      .put("mediaSessionResult", data.optString("mediaSessionResult", "TRANSPORT_CALLBACK"))
    val reason = if (mediaDecision != "ACCEPTED") mediaDecision else acceptanceReason(own)
    if (!owns() || reason != "ACCEPTING") {
      rejected.incrementAndGet(); lastResult = "REJECTED:" + reason
      val rejection = JSONObject(data.toString()).put("reason", reason).put("receivedCount", received).put("acceptedCount", count).put("rejectedCount", rejected.get())
      audit("MARKER_REJECTED", data = rejection)
      if (DiagnosticFeedbackPolicy.rejectedPress(mediaDecision)) feedback("MARKER_FAILED", "press:$received", rejection)
      try { worker.execute { try { log?.append("REJECTED", rejection) } catch (e: Exception) { fail(e) } } } catch (e: Exception) { fail(e) }
      return
    }
    audit("MARKER_ACCEPT_REQUEST", data = data)

    try { worker.execute {
      try {
        // Recheck after queue wait; a stopped sensor cannot silently advance the protocol.
        if(!owns()){audit("MARKER_REJECTED",JSONObject(data.toString()).put("reason","SESSION_REPLACED_OR_DESTROYED"));return@execute}
        if (sessionMode == "protocol" && (!SensorDiagnostics.forPurpose(diagnosticPurpose).recording() || data.optString("sensorSessionId")!=SensorDiagnostics.forPurpose(diagnosticPurpose).associatedSessionId() || own.boundSensorSession.isNotBlank()&&own.boundSensorSession!=data.optString("sensorSessionId") || sessionCount >= 20)) {
          rejected.incrementAndGet(); lastResult = "REJECTED:STATE_CHANGED_BEFORE_SAVE"
          log!!.append("REJECTED", data.put("reason", "STATE_CHANGED_BEFORE_SAVE"))
          audit("MARKER_REJECTED", data = data)
          feedback("MARKER_FAILED", "press:" + data.getInt("receivedCount"), data)
          return@execute
        }
        val label = if (sessionMode == "trial") "TEST" else if (sessionMode == "protocol") {
          if (sessionCount % 2 == 0) "BEGIN" else "END"
        } else if (sessionCount % 2 == 0) "STOP" else "RESUME"
        MarkerAcknowledgement.persist(
          marker = { log!!.append("MARKER", data.put("label", label).put("markerIndex", sessionCount).put("labelSource", "USER_BUTTON_NOT_GPS")) },
          ack = {
            if (failNextAck) { failNextAck = false; throw java.io.IOException("SYNTHETIC_MARKER_ACK_FAILURE") }
            val saved = stamp().put("markerIndex", sessionCount).put("receivedElapsed", data.getLong("elapsed"))
              .put("timestampMeaning", "ACK_WRITE_STARTED")
            log!!.append("ACK", saved) // append includes fd.sync().
            data.put("ackRecordAt", saved.getLong("wall"))
              .put("savedAt", System.currentTimeMillis()).put("savedElapsed", SystemClock.elapsedRealtime())
          },
          saved = {
            val kind = DiagnosticFeedbackPolicy.savedKind(label, true)
            if (kind.isNotEmpty()) feedback(kind, "press:" + data.getInt("receivedCount"), JSONObject(data.toString()).put("ackPersisted", true))
          })
        if (sessionMode == "protocol") {
          val sensor=SensorDiagnostics.forPurpose(diagnosticPurpose)
          if(owns() && sensor.recording() && sensor.associatedRunId()==data.optString("runId") && sensor.associatedSessionId()==data.optString("sensorSessionId")) {
            own.boundRunId=data.optString("runId");own.boundSensorSession=data.optString("sensorSessionId")
            sensor.marker(applicationContext, data)
          } else {
            DiagnosticAudit.forPurpose(diagnosticPurpose).record(applicationContext,"MARKER_LABEL_TRANSFER_REJECTED",data.optString("runId"),data.optString("sensorSessionId"),
              JSONObject(data.toString()).put("reason","STATE_CHANGED_AFTER_SAVE").put("ackPersisted",true))
          }
        }
        sessionCount++
        if (owns()) { count = sessionCount; lastLabel = label; lastAt = data.getLong("wall"); lastResult = "SAVED:" + label }
        audit("MARKER_SAVED",
          data = JSONObject(data.toString()).put("acceptedCount", sessionCount).put("saveResult", "ACK_PERSISTED"))
        if (sessionMode == "trial" && sessionCount == 10) handler.post { if (owns()) close("TRIAL_COMPLETED") }
      } catch (e: Exception) { fail(e) }
    } } catch (e: Exception) { fail(e) }
  }
  private fun close(reason: String) {
    if (state !in listOf("STARTING", "RECORDING")) { stopSelf(); return }
    state = "CLOSING"; endReason = reason;
    audit("MARKER_END_REQUEST", data = JSONObject().put("reason", reason)); ready = false; session?.isActive = false
    try { worker.execute {
      try {
        log?.append("END", stamp().put("reason", reason).put("markerCount", sessionCount)
          .put("receivedCount", received).put("rejectedCount", rejected.get())
          .put("complete", reason in listOf("USER_ENDED", "TRIAL_COMPLETED")))
        audit("MARKER_END", data = JSONObject().put("reason", reason).put("saved", sessionCount), seal = true)
        if (activeToken == recording) state = if (reason in listOf("USER_ENDED", "TRIAL_COMPLETED")) "SEALED" else "INCOMPLETE"
        handler.post { if (owns()) stopSelf() }
      } catch (e: Exception) { fail(e) }
    } } catch (e: Exception) { fail(e) }
  }
  override fun onDestroy() {
    destroyed = true
    if(ownStatus==null){super.onDestroy();return}
    routeMonitor.stop()
    handler.removeCallbacksAndMessages(null)
    if (activeToken == recording) { ready = false; alive = false }
    session?.isActive = false; session?.release(); session = null
    player?.release(); player = null
    getSystemService(AudioManager::class.java).unregisterAudioDeviceCallback(routeWatch)
    lock?.let { if (it.isHeld) it.release() }
    if (activeToken == recording && state in listOf("RECORDING", "STARTING")) { state = "INTERRUPTED"; failure = "SERVICE_DESTROYED_NO_END" }
    audit("MARKER_SERVICE_DESTROYED", data = JSONObject().put("state", state), seal = true)
    synchronized(reservationLock){if(reserved===ownStatus)reserved=null}
    super.onDestroy()
  }
  override fun onBind(intent: Intent?): IBinder? = null
}
