# H4 他用途Native制御の隔離（2026-12-10）

PR #143。旧固定d7f09d9の独立レビューMajor H4-X1への修正。Running設定OFF→legacy stopがACTIVE Cyclingのprefsと本文キューを終了させるNative反例を確認。実端末での被害、GPS/SQLite消失を確認したという意味ではない。

## 変更

- `LegacyMeasurementControl`を共有し、Running旧制御（音声、騒音、clock、sensor、marker、journal/probe）を他用途owner時・所有権読取失敗時には資源変更前に拒否する。Running/idleの通常利用と履歴・次回設定の保存は維持。
- 同一Androidプロセスの所有権変更と制御を同じmonitorで直列化。全対象Serviceは既存manifestの非exported/default process。永続ownerのOS file lock/形式/ACK条件は変更しない。別プロセス実装への一般化を主張しない。
- handler/service intentに呼出し時の世代を保持し、配送時に再確認する。legacy stopは現在のCycling batch IDを呼出し元の代用にしない。旧世代のRunning本文・workoutのTTS初期化待ちも再確認する。
- 共通FinishClock factoryは固定purposeをNativeへ渡す。旧Nativeのfallbackは維持。新規の拒否されたForegroundServiceは終了し、既存の他用途Serviceは停止しない。
- Running診断/マーカー画面は他用途計測中の操作不可理由を表示。試聴・マイク操作も制限する。UI表示は補助で、Nativeを唯一の安全境界とする。
- Cyclingの実sensor/marker capture、noiseの公開、認証済みbackup/cloud namespace等の全機能接続はF2/F4/F5/F6で行う。H4をもって提供済みとはしない。

## 検証と残件

- 旧候補d7f09d9: 118 suites / 820 tests、型/Lint成功の証跡を再利用。
- 修正のfocused JS: 4 suites / 25 tests成功。固定purpose clock、旧Native fallback、他用途診断画面の0calls、transfer/queue/codec隔離を含む。
- Native: 変更後全回帰を実行。最終件数・独立レビュー結果はPRの固定SHAコメントを正本とする。実MeasurementOwnershipとscoped Cycling音声キューを用い、ACTIVE/STOPPINGのlegacy stop、遅延intent、世代交代、読取不能、通常Running/idleを確認。
- 型チェック・Lint成功。実機・画面OFF・Bluetooth聴取は未実施、v40一括受入。端末/クラウド/既存RUN/バックアップ/APKには操作なし。
- M1のH4/H5完了、#118技術完了は固定SHAの独立再レビューと残差監査後に判定する。#118/#119はv40受入までOpen。


## H5 横断監査（技術認定は独立レビュー後）

|責務|実呼出の共通化証拠|保全/未提供境界|
|---|---|---|
|START/復旧/休憩/STOP|両Service→`createActivityService`、H1 #141|Cycling facadeは互換aliasと固定metadataだけ。通常RUN保存条件不変|
|GPS/入力保持/背景|両Service→`createActivityGps`、両task→`deliverActivityLocations`、`MeasurementSessions`|既存Running Test/Production request差を維持。GPS要求/Auto Stop閾値差分なし|
|SQLite/履歴/設定/派生値|`createActivityRepository`/`SqliteStore`、settings factories、DistancePolicy|H4差分でRunning schema/store/距離判定に変更なし。同ID二DB/設定canary試験成功|
|音声/GoalCues|RunningとCycling→`createActivityVoice`/`createGoalCues`、Cycleだけrun generation context adapter|旧Running挙動維持。未公開のPACE/騒音/目標設定等はF1/F2。独自計算の再実装なし|
|UI/地図/編集/分析|両route→`screens/running/*`、`ActivityRuntimeProvider`、子component→fixed runtime|Cycling richHistory等のgateはF3公開。#117の既存閲覧gateは延期のまま|
|転送/同期|`createRunExport`/`createPagedRunExport`/`createNativeQueue`、既存Running facade|Cycle codec/remote namespace未設定は明示拒否、Runningへfallbackしない。F5/F6で接続|
|診断|`createSensorDiagnostics`/`createDetectorJournal`/reader/replay factories、shared diagnostic screens|Cycle diagnostics:null/sensors:nullでARMED不正消費なし。実kind/header/probe bindingはF4|
|Native資源制御|共通`LegacyMeasurementControl`と既存scoped batch binding、共通FinishClock factory|旧操作による他用途干渉を拒否。accepted cleanupは診断sessionに固定して遅れても旧sessionだけ終了|

H5統合点6d24c1aの全JS: 118 suites/822 tests成功。95分の実repository/detector/PC-SQLite合成試験は全体試験内で成功。private CLIの正常連続180分（PCメモリDB、GPS5秒、2161入力）: 179枠、READY179、区間数値179/179、累計数値179/179、stale累計0。実音声の聴取率ではなく、合成生成/受付の評価。レポートは非repoのprivate領域に保存し、集計だけを記録。

通常Runningのschema、保存形式、GPS要求、Auto Stop閾値変更なし。実端末データ前後照合は今回操作していないため未実施。過去の端末照合を今回候補の成功と扱わない。Native変更分の全回帰/cleanup反例/独立レビューを確認してからH4/H5の認定とmain統合を行う。
