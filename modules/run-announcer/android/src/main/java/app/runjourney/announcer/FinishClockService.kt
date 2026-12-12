package app.runjourney.announcer

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.Intent
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager

/** GPS-independent pulse. JS derives the boundary from the durable active clock.
 * Does not invent fixes or write history from a second database connection.
 */
class FinishClockService : Service() {
  companion object {
    var pulse: (() -> Unit)? = null
    private val probeLock=Any()
    private var reservedProbe:Pair<String,String>?=null
    private var controller:FinishClockService?=null
    fun reserveProbe(purpose:String,token:String):Boolean=synchronized(probeLock){if(reservedProbe!=null||controller!=null)false else{reservedProbe=purpose to token;true}}
    fun cancelProbe(purpose:String,token:String){
      val current=synchronized(probeLock){if(reservedProbe==(purpose to token))reservedProbe=null;controller}
      current?.handler?.post { if(current.diagnosticProbePurpose==purpose&&current.diagnosticProbeToken==token&&current.previewUntil>0)current.stopSelf(current.latestStartId) }
    }
    private fun validProbe(purpose:String,token:String)=synchronized(probeLock){reservedProbe==(purpose to token)}
  }
  @Volatile private var diagnosticProbeToken=""
  @Volatile private var diagnosticProbePurpose="running"
  private var latestStartId=0
  override fun onCreate(){super.onCreate();synchronized(probeLock){controller=this}}
  private var previewUntil = 0L
  private val handler = Handler(Looper.getMainLooper())
  private var lock: PowerManager.WakeLock? = null
  private val tick = object : Runnable {
    override fun run() {
      if(previewUntil>0 && android.os.SystemClock.elapsedRealtime()>=previewUntil){stopSelf();return}
      try { pulse?.invoke() } catch (e: Exception) { android.util.Log.w("RunJourneyClock", "JS pulse unavailable", e) }
      handler.postDelayed(this, 1000)
    }
  }
  private var acceptedControlStart = false
  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    val probe=intent?.getStringExtra("diagnosticClockToken")?:""
    if(probe.isNotBlank()&&!validProbe(intent?.getStringExtra("activityClockPurpose")?:"running",probe)){if(!acceptedControlStart)stopSelf(startId);return START_NOT_STICKY}
    var admitted = false
    val result = LegacyMeasurementControl.forPurpose(this, intent?.getStringExtra("activityClockPurpose") ?: "running", START_NOT_STICKY, LegacyMeasurementControl.expected(intent)) {
      admitted = true; onAcceptedStartCommand(intent, flags, startId)
    }
    // A newly-created, rejected foreground service must not hit Android's
    // foreground deadline. Never stop an existing other-purpose service.
    if(!admitted){if(probe.isNotBlank())cancelProbe(intent?.getStringExtra("activityClockPurpose")?:"running",probe);if(!acceptedControlStart)stopSelf(startId)}
    return result
  }
  private fun onAcceptedStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    acceptedControlStart = true
    latestStartId=startId
    val lease=intent?.getLongExtra("previewMs",0)?:0
    diagnosticProbePurpose=intent?.getStringExtra("activityClockPurpose")?:"running"
    diagnosticProbeToken=if(lease>0)intent?.getStringExtra("diagnosticClockToken")?:"" else ""
    if(lease<=0)synchronized(probeLock){reservedProbe=null}
    val upgradingPreview=previewUntil>0 && lease<=0
    previewUntil=if(lease>0)android.os.SystemClock.elapsedRealtime()+lease.coerceIn(1,if(intent?.getBooleanExtra("journalProbe",false)==true)90000 else 30000) else 0
    val channel = "runjourney-finish-clock"
    getSystemService(NotificationManager::class.java).createNotificationChannel(NotificationChannel(channel, "走行終了条件", NotificationManager.IMPORTANCE_LOW))
    startForeground(3801, Notification.Builder(this, channel).setContentTitle("RunJourneyでランニングを記録中")
      .setContentText("目標達成時に計測を終了します").setSmallIcon(android.R.drawable.ic_menu_mylocation).setOngoing(true).build())
    if (lock?.isHeld != true || upgradingPreview) {
      lock?.let {if(it.isHeld)it.release()}
      lock = getSystemService(PowerManager::class.java)
        .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "RunJourney:FinishClock").apply { if(previewUntil>0)acquire((previewUntil-android.os.SystemClock.elapsedRealtime()).coerceAtLeast(1)) else acquire() }
    }
    handler.removeCallbacks(tick); handler.post(tick)
    return START_NOT_STICKY
  }
  override fun onDestroy() { synchronized(probeLock){if(controller===this)controller=null;if(reservedProbe==(diagnosticProbePurpose to diagnosticProbeToken))reservedProbe=null}; handler.removeCallbacks(tick); lock?.let { if (it.isHeld) it.release() }; super.onDestroy() }
  override fun onBind(intent: Intent?): IBinder? = null
}
