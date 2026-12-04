package app.runjourney.announcer

import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk=[28])
class MeasurementVoiceBindingTest {
  private fun owner(kind: String, status: String = "ACTIVE") = JSONObject().put("binding", JSONObject()
    .put("purpose", kind).put("sessionId", "same-id").put("status", status).put("generation", 4).put("startedAt", 1000))
  private fun control(command: String) = JSONObject().put("activityControl", command).put("runId", "cycling:same-id")
    .put("measurementGeneration", 4).put("ended", command == "stop").put("activityStartedAt", 1000).put("activityIntervalMs", 300000)
  @Test fun controlsRequireMatchingSportSessionAndGeneration() {
    assertTrue(MeasurementVoiceBinding.acceptsControl(owner("cycling"), control("start")))
    assertFalse(MeasurementVoiceBinding.acceptsControl(owner("running"), control("start")))
    assertFalse(MeasurementVoiceBinding.acceptsControl(owner("cycling"), control("stop").put("measurementGeneration", 3)))
    assertFalse(MeasurementVoiceBinding.acceptsControl(owner("cycling"), control("stop").put("measurementGeneration", 4.5)))
    assertFalse(MeasurementVoiceBinding.acceptsControl(owner("cycling"), control("stop").put("measurementGeneration", "4")))
    assertFalse(MeasurementVoiceBinding.acceptsControl(owner("cycling"), control("stop").put("runId", "cycling:other")))
    assertFalse(MeasurementVoiceBinding.acceptsControl(JSONObject().put("binding", JSONObject.NULL), control("start")))
  }
  @Test fun previewFenceRequiresIdleOwnerAndLiveFenceRequiresExactGeneration() {
    val idle = JSONObject().put("binding", JSONObject.NULL)
    assertTrue(MeasurementVoiceBinding.acceptsFence(idle, "preview-cues-cycling-test", 0))
    assertFalse(MeasurementVoiceBinding.acceptsFence(owner("running"), "preview-cues-cycling-test", 0))
    assertFalse(MeasurementVoiceBinding.acceptsFence(idle, "cycling:same-id", 0))
    assertTrue(MeasurementVoiceBinding.acceptsFence(owner("cycling"), "cycling:same-id", 4))
    assertFalse(MeasurementVoiceBinding.acceptsFence(owner("cycling"), "cycling:same-id", 3))
  }
  @Test fun terminalDeliveryRetainsGlobalGenerationAfterOwnerFinish() {
    val idle = JSONObject().put("binding", JSONObject.NULL).put("generation", 5)
    assertFalse(MeasurementVoiceBinding.acceptsPacketGeneration(idle, "cycling:same-id", 4, true))
    assertTrue(MeasurementVoiceBinding.acceptsPacketGeneration(idle, "cycling:same-id", 5, true))
    assertFalse(MeasurementVoiceBinding.acceptsPacketGeneration(idle, "cycling:same-id", 5, false))
  }
  @Test fun stoppedOwnersAcceptTerminalControlOnlyAndStartUsesTheFixedClock() {
    assertTrue(MeasurementVoiceBinding.acceptsControl(owner("cycling", "STOPPING"), control("stop")))
    assertFalse(MeasurementVoiceBinding.acceptsControl(owner("cycling", "STOPPING"), control("start")))
    assertFalse(MeasurementVoiceBinding.acceptsControl(owner("cycling"), control("start").put("activityStartedAt", 1001)))
    assertFalse(MeasurementVoiceBinding.acceptsControl(owner("cycling"), control("start").put("activityIntervalMs", 0)))
    assertFalse(MeasurementVoiceBinding.acceptsControl(owner("cycling"), control("stop").put("ended", false)))
  }
  @Test fun clockAndDistanceControlsRejectInvalidValuesAndUnknownCommands() {
    assertTrue(MeasurementVoiceBinding.acceptsControl(owner("cycling"), control("clock").put("activeMs", 100).put("confirmedActiveMs", -1)))
    assertFalse(MeasurementVoiceBinding.acceptsControl(owner("cycling"), control("clock").put("activeMs", -1).put("confirmedActiveMs", -1)))
    assertTrue(MeasurementVoiceBinding.acceptsControl(owner("cycling"), control("distance").put("distanceMeters", 123)))
    assertFalse(MeasurementVoiceBinding.acceptsControl(owner("cycling"), control("distance").put("distanceMeters", -1)))
    assertFalse(MeasurementVoiceBinding.acceptsControl(owner("cycling"), control("unknown")))
  }
  @Test fun sameRecordIdsCannotCrossSportVoiceContexts() {
    assertTrue(MeasurementVoiceBinding.accepts(owner("running"), "same-id", false))
    assertFalse(MeasurementVoiceBinding.accepts(owner("running"), "cycling:same-id", false))
    assertTrue(MeasurementVoiceBinding.accepts(owner("cycling"), "cycling:same-id", false))
    assertFalse(MeasurementVoiceBinding.accepts(owner("cycling"), "same-id", true))
  }
  @Test fun stoppingAcceptsOnlySameOwnerTerminalCancellationAndGenericAcceptsNoSportVoice() {
    assertFalse(MeasurementVoiceBinding.accepts(owner("cycling", "STOPPING"), "cycling:same-id", false))
    assertTrue(MeasurementVoiceBinding.accepts(owner("cycling", "STOPPING"), "cycling:same-id", true))
    assertFalse(MeasurementVoiceBinding.accepts(owner("generic"), "same-id", false))
  }
}
