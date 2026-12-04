package app.runjourney.announcer

import org.json.JSONObject

/** Called before touching the common queue. A late old-purpose packet cannot
 * cancel or replace the current purpose's audio context. Legacy binaries had no owner file.
 */
internal object MeasurementVoiceBinding {
  private fun generationNumber(value: Any?): Long? {
    if (value !is Number || !value.toDouble().isFinite() || value.toDouble() < 1 || value.toDouble() > 9007199254740991.0 || value.toDouble() != value.toLong().toDouble()) return null
    return value.toLong()
  }
  fun acceptsPacketGeneration(owner: JSONObject, runId: String, generation: Any?, ended: Boolean): Boolean {
    val number = generationNumber(generation) ?: return false
    return if (owner.isNull("binding")) ended && runId.isNotBlank() && owner.optLong("generation", -1) == number
      else acceptsGeneration(owner, runId, number) && accepts(owner, runId, ended)
  }
  fun acceptsFence(owner: JSONObject, runId: String, generation: Long): Boolean =
    generation == 0L && owner.isNull("binding") && runId.startsWith("preview-cues-") || acceptsGeneration(owner, runId, generation)
  fun acceptsGeneration(owner: JSONObject, runId: String, generation: Any?): Boolean {
    val number = generationNumber(generation) ?: return false
    if (owner.isNull("binding")) return false
    return owner.getJSONObject("binding").optLong("generation", -1) == number && accepts(owner, runId, true)
  }
  fun acceptsControl(owner: JSONObject, packet: JSONObject): Boolean {
    val command = packet.optString("activityControl")
    val runId = packet.optString("runId")
    val generation = packet.opt("measurementGeneration")
    if (command !in listOf("start", "stop", "clock", "distance") || owner.isNull("binding")) return false
    val binding = owner.getJSONObject("binding")
    if (!acceptsGeneration(owner, runId, generation) || !accepts(owner, runId, command == "stop")) return false
    if (command == "stop") return packet.optBoolean("ended")
    if (packet.optBoolean("ended")) return false
    return when(command) {
      "start" -> packet.optLong("activityStartedAt", -1) == binding.getLong("startedAt") &&
        packet.optLong("activityIntervalMs", -1) in 60_000L..86_400_000L
      "clock" -> packet.optDouble("activeMs", Double.NaN).let { it.isFinite() && it >= 0 } &&
        packet.optDouble("confirmedActiveMs", Double.NaN).let { it.isFinite() && it >= -1 }
      "distance" -> packet.optDouble("distanceMeters", Double.NaN).let { it.isFinite() && it >= 0 }
      else -> false
    }
  }
  fun accepts(owner: JSONObject, runId: String, ended: Boolean): Boolean {
    if(owner.isNull("binding")) return true
    val binding = owner.getJSONObject("binding")
    val id = binding.getString("sessionId")
    val expected = when(binding.getString("purpose")) {
      "running" -> id; "cycling" -> "cycling:$id"; else -> return false
    }
    return runId == expected && (binding.getString("status") == "ACTIVE" || ended && binding.getString("status") in listOf("STOPPING", "FINISH_FAILED"))
  }
}
