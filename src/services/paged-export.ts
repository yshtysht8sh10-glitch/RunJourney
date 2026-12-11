import type {ActivityKind} from '@/domain/measurement-profile';
import { File, Paths, FileMode } from "expo-file-system";
import * as Sharing from "expo-sharing";
import * as Crypto from "expo-crypto";
import { RunRepository } from "../repositories/run-repository";
import { pagedFileLines } from "../domain/paged-file";
export function createPagedRunExport(source:typeof RunRepository.pagedSource,available=true,kind:ActivityKind='running'){if(kind!=='running'&&kind!=='cycling')throw Error('未対応の運動種別です');return async function exportPagedRun(id: string) {
  if(!available)throw Error('この運動種別の安全なページExportは未接続です');
  if (!(await Sharing.isAvailableAsync()))
    throw new Error("この端末では共有を利用できません");
  const file = new File(
    Paths.cache,
    `runjourney-${kind==='cycling'?'cycling-':''}paged-${Crypto.randomUUID()}.ndjson`,
  );
  file.create({ overwrite: false });
  let handle: ReturnType<File["open"]> | undefined;
  try {
    handle = file.open(FileMode.WriteOnly);
    for await (const line of pagedFileLines([source(id)],kind)) {
      handle.writeBytes(new TextEncoder().encode(line));
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    handle.close();
    handle = undefined;
    await Sharing.shareAsync(file.uri, {
      mimeType: "application/x-ndjson",
      dialogTitle: "GPSページファイルを保存 / 共有",
    });
  } finally {
    handle?.close();
    if (file.exists) file.delete();
  }
};}
export const exportPagedRun=createPagedRunExport(RunRepository.pagedSource);
