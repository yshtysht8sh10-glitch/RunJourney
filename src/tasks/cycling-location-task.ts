import {CyclingSensorDiagnostics} from '@/services/cycling-sensor-diagnostics';
import * as Location from 'expo-location';
import * as TaskManager from 'expo-task-manager';
import { AppState } from 'react-native';
import { CyclingRepository } from '@/repositories/cycling-repository';
import { deliverActivityLocations, locationObservation } from '@/services/activity-location-delivery';
import { CyclingVoice } from '@/services/cycling-voice';

export const CYCLING_LOCATION_TASK_NAME = 'runjourney-cycling-location';
export async function ingestCyclingLocationBatch(locations: Location.LocationObject[], receivedAt = Date.now(), appState = AppState.currentState ?? 'unknown') {
  let updated = await deliverActivityLocations('cycling', locations, receivedAt, true,
    () => CyclingRepository.getActive(), async locations => {
      CyclingSensorDiagnostics.gps(locations,receivedAt);
      return CyclingRepository.ingest(locations.map(location => locationObservation(location, receivedAt)), appState, true);
    }, CyclingRepository.repository.flushCheckpoint);
  if (updated && !updated.endedAt) {
    const latest = await CyclingRepository.getActive();
    if (!latest || latest.id !== updated.id || latest.startedAt !== updated.startedAt || latest.endedAt) return updated;
    updated = latest;
    if(updated.finishGoal&&updated.finishGoal.kind!=='manual'){
      // The shared goal STOP drains input leases: invoke only after delivery.
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const {CyclingService}=require('@/services/cycling-service') as typeof import('@/services/cycling-service');
      if(await CyclingService.checkGoal(updated))return updated;
    }
    void CyclingVoice.update(updated, receivedAt).catch(error => console.warn('Cycling voice unavailable; GPS retained', error));
  }
  return updated;
}
if (!TaskManager.isTaskDefined(CYCLING_LOCATION_TASK_NAME)) TaskManager.defineTask<{ locations: Location.LocationObject[] }>(CYCLING_LOCATION_TASK_NAME, async ({ data, error }) => {
  // OS errors do not touch Running diagnostics or dispose the retryable Cycling draft.
  if (error) { console.warn('Cycling GPS task error; draft retained'); return; }
  if (data?.locations?.length) await ingestCyclingLocationBatch(data.locations);
});
