import * as DocumentPicker from 'expo-document-picker';
import { File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import { Backup, exportFilename, MAX_BACKUP_BYTES, parseBackup } from '@/utils/run-backup';
import { serializeAnalysis } from '@/utils/run-analysis-export';
import { RunRecord } from '@/types/run';
import * as Crypto from 'expo-crypto';
import { database } from '@/repositories/database';
import { decodeBackup, encodeBackup } from '@/repositories/sqlite-backup';
import { SqlSnapshot,type SqliteStore } from '@/repositories/sqlite-store';
import type {ActivityKind,DistancePolicy} from '@/domain/measurement-profile';

async function share(text: string, name: string, mimeType: string) {
  if (!await Sharing.isAvailableAsync()) throw new Error('この端末ではファイル共有を利用できません');
  const dot = name.lastIndexOf('.');
  const file = new File(Paths.cache, `${name.slice(0,dot)}-${Crypto.randomUUID()}${name.slice(dot)}`);
  file.create({ overwrite: false });
  try { file.write(text); await Sharing.shareAsync(file.uri, { mimeType, UTI: mimeType === 'application/json' ? 'public.json' : 'net.daringfireball.markdown', dialogTitle: 'Exportを保存 / 共有' }); }
  finally { if (file.exists) file.delete(); }
}
export type SelectedBackup={backup:Backup;snapshot?:SqlSnapshot};
export type ActivityBackupCodec={
 kind:ActivityKind;
 encode:typeof encodeBackup;
 decode(text:string,digest:Parameters<typeof decodeBackup>[1]):Promise<SelectedBackup>;
};
export const RUNNING_BACKUP_CODEC:ActivityBackupCodec={kind:'running',encode:encodeBackup,async decode(text,digest){
 if(JSON.parse(text)?.format==='runjourney-sqlite-backup'){
  const backup=await decodeBackup(text,digest);
  return {snapshot:backup.snapshot,backup:{format:'runjourney-backup',schemaVersion:1,exportedAt:Date.parse(backup.exportedAt),app:{},runs:backup.snapshot.runs}};
 }
 return {backup:parseBackup(text),snapshot:undefined};
}};
export function createRunExport(options:{kind:ActivityKind;open:()=>Promise<SqliteStore>;policy?:DistancePolicy;codec?:ActivityBackupCodec}){
 const {kind,open,policy}=options;
 const selected=options.codec??(kind==='running'?RUNNING_BACKUP_CODEC:undefined);
 const codec=selected?Object.freeze({...selected}):undefined;
 if(codec&&codec.kind!==kind)throw Error('バックアップと保存先の運動種別が一致しません');
 const requireCodec=()=>{if(!codec)throw Error('この運動種別の安全なバックアップ形式は未接続です');return codec;};
 const filename=(name:string)=>kind==='running'?name:name.replace('runjourney-','runjourney-cycling-');
async function exportBackup() {
  const now = Date.now();
  const encoding=requireCodec();
  const text = await encoding.encode(await open(), digest, new Date(now).toISOString());
  await share(text, filename(exportFilename('backup', now)), 'application/json');
}
async function pickBackup(): Promise<{ name: string; backup: Backup; snapshot?: SqlSnapshot } | null> {
  const encoding=requireCodec();
  const result = await DocumentPicker.getDocumentAsync({ type: '*/*', multiple: false, copyToCacheDirectory: true });
  if (result.canceled) return null;
  const asset = result.assets[0], file = new File(asset.uri);
  try {
    if ((asset.size ?? file.size) > MAX_BACKUP_BYTES) throw new Error('バックアップが大きすぎます（上限50MB）');
    const text = await file.text();
    return {name:asset.name,...await encoding.decode(text,digest)};
  } finally { if (file.exists) file.delete(); }
}
async function exportAnalysis(run: RunRecord) {
  requireCodec();
  await share(serializeAnalysis(run,undefined,policy), filename(exportFilename('run', Date.parse(run.startedAt))), 'text/markdown');
}

async function exportVoiceLog(text: string) {
  requireCodec();
  await share(text, filename(`runjourney-voice-${Date.now()}.json`), 'application/json');
}
return {available:!!codec,exportBackup,pickBackup,exportAnalysis,exportVoiceLog};
}
const digest = (text: string) => Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, text);
export const {exportBackup,pickBackup,exportAnalysis,exportVoiceLog}=createRunExport({kind:'running',open:database});
