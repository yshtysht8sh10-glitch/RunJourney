import {CYCLING_PROFILE} from '@/domain/measurement-profile';
import {CyclingRepository} from '@/repositories/cycling-repository';
import {CyclingActivitySettings} from '@/repositories/cycling-activity-settings';
import {cyclingDatabase} from '@/repositories/cycling-database';
import {CyclingAdaptiveAudio} from './cycling-voice';
import {CyclingDetectorJournal,cyclingJournalAllowed,replayCyclingDetectorJournal} from './cycling-detector-journal';
import {CyclingSensorDiagnostics} from './cycling-sensor-diagnostics';
import {detectorJournalNative} from './detector-journal';
import {createActivityJournalPort} from './activity-journal-port';
import {createActivitySensorPort} from './activity-sensor-port';
import {createActivityMarkerPort} from './activity-marker-port';
import {createDiagnosticAnnouncer} from './diagnostic-announcer';
import {createDiagnosticClock} from './diagnostic-clock';
import {createDetectorDeviceProbes} from './detector-device-probe';
import {createGoalCues} from './goal-cues';
import {createActivityVoice} from './activity-voice';
import {createCueProbe} from './goal-cue-probe';
import {diagnosticMeasurementActive} from './diagnostic-idle';
import {DEFAULT_VOICE_ITEMS} from '@/utils/voice-format';

const journal=createActivityJournalPort('cycling',detectorJournalNative),sensor=createActivitySensorPort('cycling',detectorJournalNative),marker=createActivityMarkerPort('cycling',detectorJournalNative);
const preview=createDiagnosticAnnouncer('cycling',detectorJournalNative);
export const cyclingDiagnosticNative=()=>({...preview(),...journal.native,...sensor.native,...marker.native,
 detectorJournalDeviceScreen:()=>detectorJournalNative().detectorJournalDeviceScreen?.()??true,
});
const allowed=()=>cyclingJournalAllowed()&&CyclingSensorDiagnostics.available()&&marker.available();
const cues=createGoalCues({repository:CyclingRepository.repository,settings:CyclingActivitySettings.cues,open:cyclingDatabase,policy:CYCLING_PROFILE.distance,diagnosticPurpose:'cycling',announcer:preview,
 probe:kind=>cueProbe(kind)});
const cueProbe=createCueProbe({repository:CyclingRepository.repository,native:preview,clock:createDiagnosticClock('cycling',detectorJournalNative),cues,profile:CYCLING_PROFILE,hasActive:diagnosticMeasurementActive});
const voice=createActivityVoice({repository:CyclingRepository.repository,storage:CyclingActivitySettings.storage,clockSettings:CyclingActivitySettings.clock,warningSettings:CyclingActivitySettings.warning,cueSettings:CyclingActivitySettings.cues,cues,audio:CyclingAdaptiveAudio,
 announcer:preview,diagnosticPurpose:'cycling',distancePolicy:CYCLING_PROFILE.distance,pacePolicy:CYCLING_PROFILE.pace,defaultItems:{...DEFAULT_VOICE_ITEMS,speed:CYCLING_PROFILE.voice.defaultSpeed},speedBasis:CYCLING_PROFILE.voice.speedBasis});
const probes=createDetectorDeviceProbes({repository:CyclingRepository.repository,journal:CyclingDetectorJournal,allowed,native:cyclingDiagnosticNative,replay:replayCyclingDetectorJournal,profile:CYCLING_PROFILE,clock:createDiagnosticClock('cycling',detectorJournalNative),hasActive:diagnosticMeasurementActive});
export const CyclingDiagnostics=Object.freeze({sensor:CyclingSensorDiagnostics,journal:CyclingDetectorJournal,allowed,journalNative:cyclingDiagnosticNative,replay:replayCyclingDetectorJournal,
 native:cyclingDiagnosticNative,voice,cues,audio:CyclingAdaptiveAudio,runProbe:probes.run,verifyProbes:probes.verify});
