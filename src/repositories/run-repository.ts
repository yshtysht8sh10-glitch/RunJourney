import { database } from './database';
import { DetectorJournal } from '@/services/detector-journal';
import { createActivityRepository } from './activity-repository';
/** Compatibility facade: existing Running callers retain the same fixed store and hooks. */
export const RunRepository = createActivityRepository(() => database(), { journal: DetectorJournal });
