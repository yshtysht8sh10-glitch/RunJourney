package app.runjourney.announcer

/** Module-lifetime capture tickets. A late open ACK must close its own capture,
 * never the replacement module's current capture. No RUN/audio side effects. */
internal class DiagnosticCaptureRegistry(private val stop:(String,String)->Unit) {
 private val lock=Any()
 private var closed=false
 private val captures=mutableMapOf<String,String>()
 fun accept(purpose:String,id:String):Boolean {
  val accepted=synchronized(lock){if(closed)false else{captures[purpose]=id;true}}
  if(!accepted)stop(purpose,id)
  return accepted
 }
 fun capture(purpose:String):String?=synchronized(lock){captures[purpose]}
 fun close(){
  val owned=synchronized(lock){closed=true;captures.toMap().also{captures.clear()}}
  owned.forEach{(purpose,id)->stop(purpose,id)}
 }
}
