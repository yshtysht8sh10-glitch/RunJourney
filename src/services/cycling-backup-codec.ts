import type {ActivityBackupCodec} from './run-export';
import {encodeBackup,decodeBackup,validateSnapshot} from '@/repositories/sqlite-backup';
import {canonical,type SqlSnapshot} from '@/repositories/sqlite-store';
import {CYCLING_SETTINGS_KEY,validateCyclingSettings} from '@/repositories/cycling-settings';

const FORMAT='runjourney-cycling-sqlite-backup';
/** Separate outer format keeps old Running importers from accepting Cycling.
 * The existing snapshot encoder/validator and restore transaction remain shared.
 * SHA-256 detects corruption; it is not a secret-key signature or encryption. */
function validateCyclingSnapshot(snapshot:SqlSnapshot){
 validateSnapshot(snapshot);
 const aggregate=snapshot.settings[CYCLING_SETTINGS_KEY];
 if(aggregate!==undefined)validateCyclingSettings(JSON.parse(aggregate));
 for(const run of [...snapshot.runs,...(snapshot.draft?[snapshot.draft]:[])])
  validateCyclingSettings((run as typeof run & {cyclingSettings:Parameters<typeof validateCyclingSettings>[0]}).cyclingSettings);
}
export const CYCLING_BACKUP_CODEC:ActivityBackupCodec={kind:'cycling',
 async encode(store,digest,exportedAt){
  const payload=JSON.parse(await encodeBackup(store,digest,exportedAt));
  validateCyclingSnapshot(payload.snapshot);
  const body={format:FORMAT,schemaVersion:1,activity:'cycling',payload};
  return canonical({...body,sha256:await digest(canonical(body))});
 },
 async decode(text,digest){
  const envelope=JSON.parse(text);
  if(!envelope || envelope.format!==FORMAT || envelope.schemaVersion!==1 || envelope.activity!=='cycling' || typeof envelope.sha256!=='string'
   || Object.keys(envelope).some(key=>!['format','schemaVersion','activity','payload','sha256'].includes(key)))throw Error('サイクリング専用バックアップの形式・運動種別を確認してください');
  const {sha256,...body}=envelope;
  if(await digest(canonical(body))!==sha256)throw Error('バックアップのSHA-256が一致しません');
  const decoded=await decodeBackup(canonical(envelope.payload),digest);
  validateCyclingSnapshot(decoded.snapshot);
  return {snapshot:decoded.snapshot,backup:{format:'runjourney-backup',schemaVersion:1,exportedAt:Date.parse(decoded.exportedAt),app:{activity:'cycling'},runs:decoded.snapshot.runs}};
 },
};
