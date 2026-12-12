import {CYCLING_PROFILE} from '@/domain/measurement-profile';
import {createActivityJournalPort} from './activity-journal-port';
import {createDetectorJournal,createDetectorJournalReader,detectorJournalAllowed,detectorJournalNative} from './detector-journal';
const port=createActivityJournalPort('cycling',detectorJournalNative);
export const cyclingJournalAllowed=()=>detectorJournalAllowed()&&port.available();
export const cyclingJournalNative=()=>port.native;
export const CyclingDetectorJournal=createDetectorJournal(cyclingJournalNative,cyclingJournalAllowed);
export const replayCyclingDetectorJournal=createDetectorJournalReader(cyclingJournalNative,CYCLING_PROFILE.distance);
