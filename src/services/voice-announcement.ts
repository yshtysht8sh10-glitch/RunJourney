import { createActivityVoice } from './activity-voice';
import { RunRepository } from '@/repositories/run-repository';
import SettingsStorage from '@/repositories/storage';
import { ClockSettingsRepository } from '@/repositories/clock-settings';
import { GoalWarningSettingsRepository } from '@/repositories/goal-warning-settings';
import { GoalCueSettings } from '@/repositories/goal-cue-settings';
import { GoalCues } from './goal-cues';
import { AdaptiveAudio } from './adaptive-audio';

export { createActivityVoice } from './activity-voice';
export const VoiceAnnouncement = createActivityVoice({ repository: RunRepository, storage: SettingsStorage,
  clockSettings: ClockSettingsRepository, warningSettings: GoalWarningSettingsRepository,
  cueSettings: GoalCueSettings, cues: GoalCues, audio: AdaptiveAudio });
