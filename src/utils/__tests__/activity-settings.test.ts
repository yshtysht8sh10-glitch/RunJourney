import { createClockSettings } from '@/repositories/clock-settings';
import { createFinishSettings } from '@/repositories/finish-settings';
import { createGoalWarningSettings } from '@/repositories/goal-warning-settings';
import { createRouteMapSettings } from '@/repositories/route-map-settings';
import { createRunSettings } from '@/repositories/run-settings';
import type { SettingsStore } from '@/repositories/storage';

function fixture() {
  const data = new Map<string, string>(); let fail = false;
  const store: SettingsStore = {
    async getItem(key) { return data.get(key) ?? null; },
    async setItem(key, value) { if (fail) throw Error('disk'); data.set(key, value); },
  };
  return { store, data, fail: () => { fail = true; } };
}

test('same setting keys in independent stores isolate values and caches across recreation', async () => {
  const a = fixture(), b = fixture(), clockA = createClockSettings(a.store), clockB = createClockSettings(b.store);
  expect(await clockB.get()).toEqual({ enabled: false, minutes: 10 });
  await clockA.save({ enabled: true, minutes: 5 });
  expect(await clockB.get()).toEqual({ enabled: false, minutes: 10 });
  expect(await createClockSettings(a.store).get()).toEqual({ enabled: true, minutes: 5 });
  const copy = await clockA.get(); copy.enabled = false;
  expect((await clockA.get()).enabled).toBe(true);
  await createRunSettings(a.store).save({ autoStop: true, break: true });
  await createRouteMapSettings(a.store).save(true);
  await createFinishSettings(a.store).save({ kind: 'distance', meters: 7000 });
  expect(await createRunSettings(b.store).get()).toEqual({ autoStop: false, break: false });
  expect(await createRouteMapSettings(b.store).get()).toBe(false);
  expect(await createFinishSettings(b.store).get()).toEqual({ kind: 'manual' });
  expect(b.data.size).toBe(0);
});

test('cache updates occur only after durable write and invalid values never replace saved values', async () => {
  const f = fixture(), clock = createClockSettings(f.store);
  await clock.save({ enabled: true, minutes: 5 });
  f.fail();
  await expect(clock.save({ enabled: false, minutes: 15 })).rejects.toThrow('disk');
  expect(await clock.get()).toEqual({ enabled: true, minutes: 5 });
  await expect(clock.save({ enabled: true, minutes: 7 })).rejects.toThrow();
  expect(await createClockSettings(f.store).get()).toEqual({ enabled: true, minutes: 5 });
});

test('goal warning caches and explicit namespace keys remain instance-local', async () => {
  const f = fixture(), a = createGoalWarningSettings(f.store, 'a'), b = createGoalWarningSettings(f.store, 'b');
  const initial = await b.get();
  await a.save({ ...initial, distanceMeters: 1000 });
  expect(await b.get()).toEqual(initial);
  expect(await createGoalWarningSettings(f.store, 'a').get()).toEqual({ ...initial, distanceMeters: 1000 });
  expect(f.data.has('b')).toBe(false);
});
