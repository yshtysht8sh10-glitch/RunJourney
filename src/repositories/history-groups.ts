import Storage, { type SettingsStore } from './storage';
import { database } from './database';
import { RunRepository } from './run-repository';
import { HISTORY_GROUP_KEY, encodeHistoryGroups, parseHistoryGroups, summarizeGroup, type HistoryGroup, type GroupMember } from '../domain/history-groups';
import type { LocationPoint } from '../types/run';
import type { SqliteStore } from './sqlite-store';
import type { DistancePolicy } from '../domain/measurement-profile';
export function createHistoryGroupsRepository(
  storage: SettingsStore, open: () => Promise<SqliteStore>,
  records: Pick<typeof RunRepository, 'pagedSource'>,
  policy?: DistancePolicy,
  key = HISTORY_GROUP_KEY,
) {
let queue: Promise<unknown> = Promise.resolve();
function serialized<T>(fn: () => Promise<T>) { const p = queue.then(fn,fn); queue = p.then(()=>undefined,()=>undefined); return p; }
const repository = {
  async get() { return parseHistoryGroups(await storage.getItem(key)); },
  async member(id: string): Promise<GroupMember> {
    const source = records.pagedSource(id), summary = await source.summary();
    if (summary.error || summary.trashedAt) throw Error('元RUNを確認できません。元履歴は変更しません');
    let first: LocationPoint | undefined, last: LocationPoint | undefined;
    if (summary.pointCount) {
      first = ((await source.read('gps',0)).items as LocationPoint[]).find(p => p.timestamp >= Date.parse(summary.startedAt));
      last = ((await source.read('gps',Math.max(0,summary.pointCount-128))).items as LocationPoint[]).filter(p => p.timestamp <= Date.parse(summary.endedAt)).at(-1);
    }
    return { summary, first, last };
  },
  async preview(ids: string[], continuous = false) { return summarizeGroup(await Promise.all(ids.map(id => this.member(id))),continuous,policy); },
  create(ids: string[], continuous = false) { return serialized(async () => {
    const preview = await repository.preview(ids,continuous);
    const g: HistoryGroup = { id: `group-${Date.now()}-${Math.random().toString(36).slice(2)}`, memberIds: preview.memberIds, createdAt: new Date().toISOString(), continuous };
    await (await open()).atomic(async store=>{
      const groups=parseHistoryGroups(await store.readSetting(key));
      await store.writeSetting(key,encodeHistoryGroups([...groups,g]));
    }); return g;
  }); },
  remove(id: string) { return serialized(async () => {
    await (await open()).atomic(async store=>{
      const groups=parseHistoryGroups(await store.readSetting(key)).filter(g=>g.id!==id);
      await store.writeSetting(key,groups.length?encodeHistoryGroups(groups):null);
    });
  }); },
};
return repository;
}
export const HistoryGroupsRepository = createHistoryGroupsRepository(Storage, () => database(), RunRepository);
