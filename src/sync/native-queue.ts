import Storage from "../repositories/storage";
import { RunRepository } from "../repositories/run-repository";
import { PagedSyncQueue } from "./paged-protocol";
import type { firebasePagedTransport, syncClient } from "./firebase";
import type { CloudMode } from "./firebase-config";

export function createNativeQueue(dependencies:{
 storage:Pick<typeof Storage,'getItem'|'setItem'>;
 source:typeof RunRepository.pagedSource;
 client:typeof syncClient;
 transport:typeof firebasePagedTransport;
 keyPrefix?:string;
}){
const {storage,source,client:readClient,transport,keyPrefix='@runjourney/sync/paged-v2'}=dependencies;
// Each fixed destination has its own cache and persistence port. This does not
// authorize a new remote namespace or any live data transfer.
const queues = new Map<string, PagedSyncQueue>();
return async function nativeQueue(
  mode: CloudMode,
  host: string,
  owner: string,
) {
  const client = readClient(mode, host);
  if (client.auth.currentUser?.uid !== owner)
    throw new Error("認証ユーザーが一致しません");
  const key = `${keyPrefix}/${mode}/${client.auth.app.options.projectId}/${owner}`;
  let queue = queues.get(key);
  if (!queue) {
    queue = new PagedSyncQueue(
      owner,
      {
        load: () => storage.getItem(key),
        save: (value) => storage.setItem(key, value),
      },
      source,
      transport(client, owner),
    );
    queues.set(key, queue);
  }
  await queue.open();
  return queue;
}
}
function firebase(){
 // eslint-disable-next-line @typescript-eslint/no-require-imports
 return require('./firebase') as typeof import('./firebase');
}
export const nativeQueue=createNativeQueue({storage:Storage,source:RunRepository.pagedSource,
 client:(...args)=>firebase().syncClient(...args),transport:(...args)=>firebase().firebasePagedTransport(...args)});
