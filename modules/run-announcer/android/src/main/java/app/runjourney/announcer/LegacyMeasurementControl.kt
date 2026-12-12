package app.runjourney.announcer

import android.content.Context
import android.content.Intent
import android.os.Handler
import org.json.JSONObject

/** Running-only legacy resource controls. Never infer the caller from the
 * current audio batch (it may belong to Cycling). No settings/history writes. */
internal object LegacyMeasurementControl {
  const val GENERATION = "runningControlGeneration"
  fun generation(state: JSONObject): Long = state.getLong("generation")
  fun stamp(intent: Intent, state: JSONObject): Intent = intent.putExtra(GENERATION, generation(state))
  fun <T> run(context: Context, rejected: T, expected: Long? = null, block: (JSONObject) -> T): T {
    return forPurpose(context, "running", rejected, expected, block)
  }
  fun <T> forPurpose(context: Context, purpose: String, rejected: T, expected: Long? = null, block: (JSONObject) -> T): T {
    // Catch only unreadable ownership, never disguise a control's own failure.
    var entered = false
    return try { MeasurementOwnership(context).withControlState { state ->
      if (purpose !in listOf("running", "cycling") || (!state.isNull("binding") && state.getJSONObject("binding").getString("purpose") != purpose) ||
        expected != null && expected != generation(state)) rejected
      else { entered = true; block(state) }
    } } catch (error: Exception) { if (entered) throw error else rejected }
  }
  fun ticket(context: Context): Long? = run<Long?>(context, null) { generation(it) }
  fun post(context: Context, handler: Handler, action: () -> Unit) {
    postForPurpose(context,"running",handler,action)
  }
  fun postForPurpose(context:Context,purpose:String,handler:Handler,action:()->Unit) {
    val ticket=forPurpose<Long?>(context,purpose,null){generation(it)} ?: return
    handler.post { forPurpose(context,purpose,Unit,ticket){action()} }
  }
  fun expected(intent: Intent?): Long? = if (intent?.hasExtra(GENERATION) == true) intent.getLongExtra(GENERATION, -1) else null
}
