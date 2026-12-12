package app.runjourney.announcer

/** A service and every queued ACK retain this exact session object. */
internal class MarkerSessionState(val purpose:String,val token:String="") {
 @Volatile var state="OFF"
 @Volatile var count=0
 val rejected=java.util.concurrent.atomic.AtomicInteger()
 @Volatile var received=0
 @Volatile var lastResult="NONE"
 @Volatile var mode=""
 @Volatile var lastLabel=""
 @Volatile var lastAt=0L
 @Volatile var failure=""
 @Volatile var endReason=""
 @Volatile var ready=false
 @Volatile var alive=false
 @Volatile var failNextAck=false
 @Volatile var boundSensorSession=""
 @Volatile var boundRunId=""
 var controlGeneration=0L
 var unbound=false
 fun acceptsGeneration(generation:Long,bound:Boolean)=generation==controlGeneration||(unbound&&bound&&generation==controlGeneration+1)
}
