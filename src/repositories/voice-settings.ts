import type {SettingsStore} from './storage';
import {VOICE_SETTING_KEY} from './activity-settings-keys';
import {DEFAULT_VOICE_ITEMS,type VoiceItems} from '@/utils/voice-format';
const ITEMS_KEY='@runjourney/voice-items/v1';
/** Persistence only. Active Native scheduling remains the voice coordinator's job. */
export function createVoiceSettings(store:SettingsStore,defaults:VoiceItems=DEFAULT_VOICE_ITEMS){return {
 async enabled(){return await store.getItem(VOICE_SETTING_KEY)==='on';},
 async saveEnabled(enabled:boolean){await store.setItem(VOICE_SETTING_KEY,enabled?'on':'off');},
 async items():Promise<VoiceItems>{try{const stored=await store.getItem(ITEMS_KEY);return stored?{...defaults,...JSON.parse(stored)}:defaults;}catch{return defaults;}},
 async setItems(items:VoiceItems){await store.setItem(ITEMS_KEY,JSON.stringify(items));},
};}
