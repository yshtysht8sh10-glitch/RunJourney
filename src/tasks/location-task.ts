import * as Location from 'expo-location';
import * as TaskManager from 'expo-task-manager';

import { RunRepository } from '@/repositories/run-repository';
import { VoiceAnnouncement } from '@/services/voice-announcement';
import { isStandaloneTest } from '@/utils/build';
import { AppState } from 'react-native';
import { SensorDiagnostics } from '@/services/sensor-diagnostics';
import { MeasurementSessions, measurementOwnershipAvailable } from '@/services/measurement-sessions';
import { deliverActivityLocations, locationPoint, locationObservation } from '@/services/activity-location-delivery';

export const LOCATION_TASK_NAME = 'runjourney-background-location';

type LocationTaskData = { locations: Location.LocationObject[] };

/** Both device TaskManager and the isolated PC simulator enter this adapter. */
export async function ingestLocationBatch(locations: Location.LocationObject[], receivedAt = Date.now(), appState = AppState.currentState ?? 'unknown') {
  const guarded = measurementOwnershipAvailable();
  let updated = await deliverActivityLocations('running', locations, receivedAt, guarded,
    () => RunRepository.getActiveRun(), async locations => {
    SensorDiagnostics.gps(locations, receivedAt);

    const updated = isStandaloneTest()
      ? await RunRepository.appendActiveObservations(locations.map(location => locationObservation(location, receivedAt)), appState,
        observed => { void VoiceAnnouncement.updateState(observed); })
      : await RunRepository.appendActivePoints(locations.map(locationPoint));
    return updated;
  }, guarded ? RunRepository.flushCheckpoint : undefined);
    // Auto-goal requests STOP only after the input lease is released, preventing
    // a finish barrier from waiting for its own write lease.
    if (updated) {
      // A cumulative checkpoint may ACK several callbacks. Never send one of
      // their older states after a newer RAM stop/resume has already been seen.
      const latest = await RunRepository.getActiveRun();
      if (!latest || latest.id !== updated.id || latest.startedAt !== updated.startedAt) return;
      updated = latest;
      if (updated.endedAt) return;
      if (updated.finishGoal && updated.finishGoal.kind !== 'manual') {
        // Lazy load after task registration to avoid the service initialization cycle.
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const { RunService } = require('@/services/run-service') as typeof import('@/services/run-service');
        if (await RunService.checkGoal(updated)) return;
      }
      VoiceAnnouncement.updateDistance(updated.distanceMeters);
      await VoiceAnnouncement.updateRun(updated);
    }

}
if (!TaskManager.isTaskDefined(LOCATION_TASK_NAME)) {
  TaskManager.defineTask<LocationTaskData>(LOCATION_TASK_NAME, async ({ data, error }) => {
    if (error) {
      if (measurementOwnershipAvailable()) await MeasurementSessions.withInput('running', () => RunRepository.diagnosticError());
      else await RunRepository.diagnosticError();
      return;
    }
    if (data?.locations?.length) await ingestLocationBatch(data.locations);
  });
}
