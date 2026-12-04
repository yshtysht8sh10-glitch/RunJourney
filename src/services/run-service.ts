
import { RunRepository } from '@/repositories/run-repository';
import { LOCATION_TASK_NAME } from '@/tasks/location-task';
import { RunSettings } from '@/repositories/run-settings';
import { VoiceAnnouncement } from '@/services/voice-announcement';
import { PaceSettingsRepository } from '@/repositories/pace-settings';
import { ClockSettingsRepository } from '@/repositories/clock-settings';
import { FinishSettings } from '@/repositories/finish-settings';
import { AdaptiveAudio } from '@/services/adaptive-audio';
import { FinishClock } from '@/services/finish-clock';
import { SensorDiagnostics } from '@/services/sensor-diagnostics';
import { TopSettingsRepository } from '@/repositories/top-settings';
import { RUNNING_PROFILE } from '@/domain/measurement-profile';
import { createActivityGps } from './activity-gps';

import { createActivityService } from './activity-service';
export { createActivityService } from './activity-service';
export const RunService = createActivityService({profile:RUNNING_PROFILE,
 gps:createActivityGps(RUNNING_PROFILE,LOCATION_TASK_NAME),repository:RunRepository,runSettings:RunSettings,
 voice:VoiceAnnouncement,paceSettings:PaceSettingsRepository,clockSettings:ClockSettingsRepository,
 finishSettings:FinishSettings,audio:AdaptiveAudio,finishClock:FinishClock,sensors:SensorDiagnostics,topSettings:TopSettingsRepository});
