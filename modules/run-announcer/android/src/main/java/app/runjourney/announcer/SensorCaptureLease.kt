package app.runjourney.announcer

/** Physical listener exclusivity only. Never changes measurement ownership or RUN data. */
internal object SensorCaptureLease {
 private var held:Pair<String,String>?=null
 @Synchronized fun acquire(purpose:String,session:String):Boolean {
  require(purpose in listOf("running","cycling")&&session.isNotBlank())
  val next=purpose to session
  if(held!=null&&held!=next)return false
  held=next;return true
 }
 @Synchronized fun release(purpose:String,session:String){if(held==(purpose to session))held=null}
}
