import Storage, { type SettingsStore } from './storage';
export const ROUTE_MAP_KEY = '@runjourney/running/route-map/v1';
export function createRouteMapSettings(store: SettingsStore, key = ROUTE_MAP_KEY) { return {
  async get() { return await store.getItem(key) === 'on'; },
  async save(enabled: boolean) { await store.setItem(key, enabled ? 'on' : 'off'); },
}; }
export const RouteMapSettings = createRouteMapSettings(Storage);
