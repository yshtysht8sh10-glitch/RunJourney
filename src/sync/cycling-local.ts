import {createNativeQueue} from './native-queue';
import type {CloudMode} from './firebase-config';
import {emulatorClient,firebaseCyclingLocalTransport} from './firebase';
import {CyclingRepository} from '@/repositories/cycling-repository';
import {CyclingActivitySettings} from '@/repositories/cycling-activity-settings';

/** Preparing local synthetic tests does not enable the Cycling cloud UI. */
export function cyclingLocalClient(mode:CloudMode,host='127.0.0.1') {
 if(mode!=='emulator')throw Error('Cycling同期はローカルEmulator専用です');
 return emulatorClient(host);
}
export const cyclingLocalQueue=createNativeQueue({storage:CyclingActivitySettings.storage,source:CyclingRepository.repository.pagedSource,
 client:cyclingLocalClient,transport:firebaseCyclingLocalTransport,keyPrefix:'@runjourney/cycling/sync/paged-v2'});
