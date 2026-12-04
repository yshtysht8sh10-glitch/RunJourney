package app.runjourney.announcer

import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk=[28])
class ActivityVoiceControlTest {
  @Test fun serviceRejectsStaleControlBeforeChangingCurrentPreferences() {
    val context = RuntimeEnvironment.getApplication()
    val ownership = MeasurementOwnership(context, directorySync = {}, atomicReplace = { source, target ->
      java.nio.file.Files.move(source.toPath(), target.toPath(), java.nio.file.StandardCopyOption.ATOMIC_MOVE,
        java.nio.file.StandardCopyOption.REPLACE_EXISTING); Unit })
    val request = JSONObject().put("sessionId", "scoped-control").put("purpose", "cycling")
      .put("profileVersion", 1).put("databaseKey", "runjourney-cycling.sqlite").put("startedAt", 1000)
    val binding = JSONObject(ownership.command("claim", request.toString())).getJSONObject("binding")
    ownership.command("activate", binding.toString())
    val controller = Robolectric.buildService(RunAnnouncerService::class.java).create()
    try {
      val service = controller.get()
      val receive = RunAnnouncerService::class.java.getDeclaredMethod("receiveBatch", String::class.java).apply { isAccessible = true }
      val packet = JSONObject().put("runId", "cycling:scoped-control").put("measurementGeneration", binding.getLong("generation"))
        .put("activityControl", "start").put("activityStartedAt", 1000).put("activityIntervalMs", 300000)
        .put("notices", org.json.JSONArray())
      receive.invoke(service, packet.toString())
      val preferences = context.getSharedPreferences(RunAnnouncerService.PREFS, 0)
      assertTrue(preferences.getBoolean("running", false)); assertEquals(1000L, preferences.getLong("startedAtMs", -1))
      val before = preferences.all.toMap()
      receive.invoke(service, JSONObject(packet.toString()).put("activityControl", "stop").put("ended", true)
        .put("measurementGeneration", binding.getLong("generation") + 1).toString())
      assertEquals(before, preferences.all)
      receive.invoke(service, JSONObject(packet.toString()).put("activityControl", "stop").put("ended", true).put("muted", true).toString())
      assertFalse(preferences.getBoolean("running", true))
    } finally { controller.destroy() }
  }
}
