import * as Location from 'expo-location';
import * as TaskManager from 'expo-task-manager';
import { AppState } from 'react-native';
import { CyclingRepository } from '@/repositories/cycling-repository';
import { deliverActivityLocations, locationObservation } from '@/services/activity-location-delivery';
import { CyclingVoice } from '@/services/cycling-voice';

export const CYCLING_LOCATION_TASK_NAME = 'runjourney-cycling-location';
export async function ingestCyclingLocationBatch(locations: Location.LocationObject[], receivedAt = Date.now(), appState = AppState.currentState ?? 'unknown') {
  const updated = await deliverActivityLocations('cycling', locations, receivedAt, true,
    () => CyclingRepository.getActive(), locations => CyclingRepository.ingest(
      locations.map(location => locationObservation(location, receivedAt)), appState));
  if (updated && !updated.endedAt) void CyclingVoice.update(updated, receivedAt).catch(error => console.warn('Cycling voice unavailable; GPS retained', error));
  return updated;
}
if (!TaskManager.isTaskDefined(CYCLING_LOCATION_TASK_NAME)) TaskManager.defineTask<{ locations: Location.LocationObject[] }>(CYCLING_LOCATION_TASK_NAME, async ({ data, error }) => {
  // OS errors do not touch Running diagnostics or dispose the retryable Cycling draft.
  if (error) { console.warn('Cycling GPS task error; draft retained'); return; }
  if (data?.locations?.length) await ingestCyclingLocationBatch(data.locations);
});
