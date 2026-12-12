import {createSensorDiagnostics} from './sensor-diagnostics';
import {createActivitySensorPort} from './activity-sensor-port';
import {detectorJournalAllowed,detectorJournalNative} from './detector-journal';
import {CyclingDetectorJournal} from './cycling-detector-journal';
const port=createActivitySensorPort('cycling',detectorJournalNative);
export const cyclingSensorNative=()=>port.native;
export const CyclingSensorDiagnostics=createSensorDiagnostics({native:cyclingSensorNative,journal:CyclingDetectorJournal,available:()=>detectorJournalAllowed()&&port.available()});
