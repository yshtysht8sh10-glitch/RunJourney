import {runningRestoreMaintenance} from '@/services/restore-maintenance';
import { database } from './database';
import { DetectorJournal } from '@/services/detector-journal';
import { createActivityRepository } from './activity-repository';
import { RUNNING_PROFILE } from '@/domain/measurement-profile';
/** Compatibility facade: existing Running callers retain the same fixed store and hooks. */
export const RunRepository = createActivityRepository(() => database(), { journal: DetectorJournal, profile: RUNNING_PROFILE, restoreGuard:runningRestoreMaintenance });
