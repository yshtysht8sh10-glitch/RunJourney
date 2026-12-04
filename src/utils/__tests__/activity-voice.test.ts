import { createActivityVoice, type ActivityVoiceDependencies } from '@/services/activity-voice';
import { RunRepository } from '@/repositories/run-repository';
import { ClockSettingsRepository } from '@/repositories/clock-settings';
import { GoalWarningSettingsRepository } from '@/repositories/goal-warning-settings';
import { GoalCueSettings } from '@/repositories/goal-cue-settings';
import { GoalCues } from '@/services/goal-cues';
import { AdaptiveAudio } from '@/services/adaptive-audio';
import { DEFAULT_VOICE_ITEMS } from '@/utils/voice-format';

function fixture() {
  const saved = new Map<string, string>(); let fail = false;
  const dependencies: ActivityVoiceDependencies = {
    repository: RunRepository, clockSettings: ClockSettingsRepository, warningSettings: GoalWarningSettingsRepository,
    cueSettings: GoalCueSettings, cues: GoalCues, audio: AdaptiveAudio,
    storage: { async getItem(key) { return saved.get(key) ?? null; },
      async setItem(key, value) { if (fail) throw Error('disk'); saved.set(key, value); } },
  };
  return { voice: createActivityVoice(dependencies), reopen: () => createActivityVoice(dependencies), saved, fail: () => { fail = true; } };
}

test('coordinators read/write only their fixed voice settings store across recreation and failure', async () => {
  const a = fixture(), b = fixture(), items = { ...DEFAULT_VOICE_ITEMS, speed: true };
  await a.voice.setItems(items);
  expect(await a.reopen().items()).toEqual(items);
  expect(await b.voice.items()).toEqual(DEFAULT_VOICE_ITEMS);
  expect(b.saved.size).toBe(0);
  a.fail(); await expect(a.voice.setItems(DEFAULT_VOICE_ITEMS)).rejects.toThrow('disk');
  expect(await a.voice.items()).toEqual(items);
  expect(await b.voice.enabled()).toBe(false);
});
