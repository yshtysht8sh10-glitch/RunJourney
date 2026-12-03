# #118 共通化監査・#119 全機能展開計画

監査基点: main `4b97fc3deec2e2bbc063cccbe9dd9203a7e0f60c`（2026-12-03 fetch時）。
作業枝: `refactor/activity-common-118-20261203`。Phase A文書のみ、製品コード・端末・保存データ変更なし。
優先仕様は12月3日のPM指示。#118本文の旧「全機能の無条件有効化は要求しない」は#119の全機能展開方針に置き換える。

## 実装監査

分類は機能全体を一色にせず、共有コアと未共有の呼出元を別行にした。同じ関数の呼出だけで上位の動作一致とは判定しない。
以下のパスはリポジトリ直下からの相対パス。

|分類|機能・根拠となるファイル/関数|差分・移行先|
|---|---|---|
|共通化済み|`src/utils/gps-observation.ts: GpsObservationSession.ingest`|両recorderが利用。受信時刻・順序・品質・保存間隔の意味を維持|
|重複実装|`src/tasks/location-task.ts: ingestLocationBatch` / `cycling-location-task.ts: ingestCyclingLocationBatch`|コピー、固定owner照合、座標変換、保存、通知の配送骨格。RunningだけTest observations/Production points分岐、SensorDiagnostics/goalあり|
|重複実装|`src/services/run-service.ts: assertTrackingIsAvailable/requestPermissions/startLocationTask` / `cycling-service.ts: start/startGps/restore`|権限、GPS登録、FGS options。共通GPS controllerへ。Running Test=1秒/0m、通常=5秒/5m（Auto Stop時0m）、Cycling=1秒/0mを変えない|
|重複実装|`RunService.startRunOnce/restoreActiveRun/stopRun/breakRun/resumeRun` / `CyclingService.start/restore/stop/pause`|開始・復旧・終了・一時停止の責務は同じ。ただし終了順序は同一でない。Runningはgoal再評価・手動STOP合流、Cyclingはfreeze先行。単純な関数置換不可|
|共通化済み|`src/services/measurement-sessions.ts: createMeasurementSessions`、`measurement-input-buffer.ts: createMeasurementInputBuffer`、`measurement-ownership.ts`、Native `MeasurementOwnership.command`|用途/DB固定、世代、lease、ACK、STOP drain、完了ヘッダ復旧。有界FIFOと未知ACKの保全を共通基盤のまま維持|
|重複実装|`src/repositories/run-repository.ts: appendActiveObservations/appendActivePoints/prepareFinish/finishActiveRun` / `cycling-recorder.ts: CyclingRecorder.ingest/prepareFinish/finish`|RAM・直列化・checkpoint・末尾flush・保存retry。RunningのLatestCheckpointとCyclingのpendingを共通Recorderへ段階移行し、差分はhooksに限定|
|共通化済み|`src/utils/run-model.ts: detectStop/transition/stateOf/timeModel/effectiveRun`、`distance.ts: calculateDistance`|同じ判定・時間コア。CyclingはmaxSpeed注入。Running既存値と停止/休憩時間定義を固定|
|競技固有|`src/domain/measurement-profile.ts: RUNNING_PROFILE/CYCLING_PROFILE`、`cycling-metrics.ts: cyclingMetrics`|保存先、距離上限12.5/30m/s、Cycling gap15秒、ペース/速度表示。Running profile.requestIntervalMs=5000だけでは実際のTest分岐を表せない。取得/保存/表示/診断/voiceの設定を区別して集約|
|共通化済み|`src/repositories/sqlite-store.ts: SqliteStore`、`paged-store.ts: SqlitePagedStore`|共通スキーマ・保存・ページング・trash guard。Running既存スキーマ/DB名/旧形式安全gateは変更しない|
|競技固有|`src/repositories/database.ts: database` / `cycling-database.ts: cyclingDatabase`|独立DBと独立connection/cacheが必要。共通factoryへできるが用途別instanceを保持。selectedActivityグローバルで保存先を切替えない|
|重複実装|`src/services/voice-announcement.ts` / `cycling-voice.ts: CyclingVoice.update/stop`、`src/domain/cycling-voice.ts: cyclingVoiceBatch`|Native投入前のstate・dedup・周期/本文生成が別。共通announcement coordinatorへ。既存Runningのcursor/snapshot/再試行意味を正本にする|
|共通化済み|Native `RunAnnouncerService`、`MeasurementVoiceBinding`、`PeriodicVoiceQueue`、`PacePeriodicLedger`、`ClockPeriodicLedger`|chime/focus/queue/永続dedup/現在時刻/優先度。Native共有済みでもJS側の全通知機能がCyclingへ届くわけではない|
|Cycling未提供|`src/domain/pace-workout.ts`、`pace-periodic.ts`、`pace-evidence.ts`、`pace-settings.ts`、`pace-edit-guard.ts`、`use-pace-leave-guard.ts`|目標ペース、貯金/遅れ、固定周期snapshot、未保存警告、履歴レポート。#93の数値回復・累計式を再利用。Cycling profile.features.pace=falseを#119で提供可能へ|
|Cycling未提供|`finish-goal.ts`、`finish-settings.ts`、`finish-clock.ts`、`goal-cues.ts`、`goal-warning-settings.ts`、`goal-cue-settings.ts`|距離/時間目標、自動終了、予告、折返し、カウントダウン。停止/欠測/目標変更・終了時取消まで共有して展開|
|Cycling未提供|`clock-settings.ts`、`domain/run-notices.ts`、`domain/finish-voice.ts`、`utils/voice-format.ts`|時計、距離ラップ、開始/終了/結果等。Cyclingの5分通知・停止/再開は既存提供、追加項目は共通機構で拡張|
|Cycling未提供|`adaptive-audio.ts`、`components/noise-volume-settings.tsx`|騒音連動音量。ユーザー上限、fallback、マイク権限、聴取効果未受入の区別を引き継ぐ|
|重複実装|`src/app/cycling/history.tsx/detail.tsx` / `src/screens/running/history.tsx/run-detail.tsx/run-summary.tsx`、`components/run-detail-summary.tsx/native-run-pages.tsx`|一覧・detail骨格は共通化候補。Cyclingは現在簡易header/summary中心。対象レコードは(kind,id)で識別|
|Cycling未提供|`run-repository.ts: moveToTrash/restoreFromTrash/deletePermanently/purgeExpiredTrash/setStopInclusion/setRecovery`、Running `trash.tsx/run-recovery.tsx`|ごみ箱/復元/保護・停止区間補正等。共通Store能力はあるがCycling UI/入口未提供。起動/一覧から保持期限処理を新規自動実行しない|
|Cycling未提供|`repositories/history-groups.ts`、`domain/history-groups.ts`、Running `history-groups.tsx/history-group-detail.tsx`|連続RUN表示グループとmemberIds。種目内のIDだけ参照、元GPS不変を維持|
|Cycling未提供|`domain/recovery-analysis.ts/weekly-streak.ts`、`recovery-settings.ts`、`components/recovery-experiment.tsx`|実装済みの履歴分析・streak表示を棚卸対象に含める。外部AI送信を追加しない。未実装EXP/ランキング等を「既存実装」と偽らない|
|重複実装|`run-settings.ts`、各`*-settings.ts` / `cycling-settings.ts: CyclingSettingsRepository`|Storage/default/validationの上位骨格。`storage.ts`はRunning DB固定。各settingsへStorage port注入が必要。Running既存key・値・初期値・listenerを保持|
|共通化済み|`components/activity-route-map.tsx: ActivityRouteMap`、`domain/route-preview.ts/route-map-html.ts`|paged描画、表示間引き、通信OFF軌跡、tiles opt-in。競技別source/backを注入済み|
|競技固有|`src/app/cycling/map.tsx: loadEnabled/source/back` / Running `run-map.tsx`、`route-map-settings.ts`|旧map設定互換を維持し、#117はCyclingのみ閲覧gate撤去。shared rendererでtiles初期OFF/通信不可/点なしを維持。Running gateは変えない|
|Cycling未提供|`services/run-export.ts: exportBackup/pickBackup/exportAnalysis`、`paged-export.ts`、`sqlite-backup.ts: encodeBackup/decodeBackup`、Running `data-transfer.tsx`|JSON/分析Export/Import/復元。現在`database()`を直接参照。種目envelope検証とstore注入が先。旧RunningバックアップはRunningとしてだけ解釈|
|Cycling未提供|`src/sync/native-queue.ts: nativeQueue`、`firebase.ts: firebaseTransport/firebasePagedTransport`、`protocol.ts: RunSyncQueue`、`paged-protocol.ts: PagedSyncQueue`、Running `cloud-sync.tsx`|現remote pathはrunjourney/uid/runs,pagedRuns,pageBlobs。idだけで共用すると種目混同。queue/local sink/remote namespace/復元すべてkind固定が必要|
|Cycling未提供|`sensor-diagnostics.ts`、`detector-journal.ts`、Running `diagnostics.tsx/sensor-diagnostics.tsx/marker-poc.tsx`、Native sensor/marker classes|Test専用GPS/加速度/ジャイロ/5条件マーカー/保存ACK音声/診断Export。現在Running callback/startへ直結。種目のsession bindingを追加し、センサー値をAuto Stopへ混入しない|
|重複実装|Running `index.tsx/settings.tsx` と `src/app/cycling/index.tsx/settings.tsx`、`components/activity-ui.tsx`|計測/設定のUI骨格・表示責務。共有screenへ段階移行、Running操作/dirty guard/長押しSTOP/アクセシビリティを維持。route fileは薄いcontext bindingだけにする|
|競技固有|`src/app/(running)/*`、`src/app/cycling/*`、`components/legacy-running-route.tsx/top-return.tsx/activity-environment.tsx`|既存deep linkはRunningへ固定。TOP設定は競技設定とは別。UI contextだけで計測先を変えず、戻る操作でGPSを止めない|

## 推奨構造と境界

`ActivityRuntime`をkindごとに生成し、同一`ActivityRecorder`、`ActivitySessionService`、`ActivityAnnouncements`、設定/履歴portと共有画面に固定profileを注入する。既存RunService/RunRepositoryはRunning instanceへの互換facadeとして残し、呼出箇所の全面置換を避ける。Cycling facadeも同じfactoryのinstanceにする。新しい機能ごとの二組のimplementationsは作らない。

- Profile: DB/task名、Test/Production別GPS options、距離/filter値、表示単位/formatter、初期設定、機能提供条件。現在のrequestとpersistenceの差を省略しない。
- Binding: kind/id/generation/startedAt/DB/profile versionを開始時に固定。設定変更は従来の「次のSTART」とRUN中変更可能機能を区別し、既存running snapshotへ新しい必須fieldを追加しない。
- Ports: storageはDB instanceに固定。Runningの`database()`直参照はfacadeの既定値としてのみ残す。voice/goal/diagnostic hooksは既存実装を呼び、分類別の別アルゴリズムを新設しない。
- 距離policyは保存だけでなく派生計算まで注入する。`domain/run-notices.ts/history-groups.ts/paged-analysis.ts/recovery-analysis.ts/review.ts/pages.ts`、`utils/pace-analysis.ts/run-recovery.ts/run-analysis-export.ts`等の`effectiveRun`系呼出を移行チェック対象にする。Cyclingの54km/hが保存時には有効でも、分析/ラップ/グループ/ExportでRunning既定12.5m/sに戻って消えないことをgolden試験で確認する。
- DiagnosticsやPACE等の非同期後処理はdurable GPS lease解放後に実行する必要があるものを明示。SQL成功後の音声失敗を保存失敗にしない。旧世代receiptと新RUNを混ぜない。
- #118では既存提供範囲の動作を変えずfactoryへ移す。#119で同じshared functionsの提供範囲を増やす。「利用可能な全実装」と「将来Issueだけ」の区別を保つ。未提供機能の除外承認を前提にしない。

## 段階・完了条件・回帰

|段階|変更対象と順序|完了条件・試験|
|---|---|---|
|A 設計監査|本文書、独立固定SHAレビュー→PM設計/実装承認|4分類・全機能対応表と保存/クラウドの境界を確認。製品コードは未変更|
|B1 profile/GPS controller|measurement-profile、両service/options、両taskの共通delivery adapter|Running Test/ProductionとCyclingの旧optionsをexact比較。permissions拒否/既登録更新/背景復旧/受信順序/duplicate/遅延を試験|
|B2 recorder/session|RunRepository/CyclingRecorderを同じfactoryへ、legacy facade維持|同一入力のraw GPS・events・距離・時間・全SQLsnapshot一致。末尾flush/休憩境界/保存失敗/ACK喪失/STOP再試行/自動終了撤回/lease drain/世代競合を反例で固定|
|B3 storage/settings/history ports|Storageと各設定・履歴・page-sourceの固定store注入|同じID/同じkeyを両DBへ置く。片方の更新/trash/復元/分析/group操作が他方を変えない。既存Running key・backup/schemaに変更なし|
|B4 announcements/UI|既存Running voice coordinatorとscreen/componentを共用化|既存種別/周期/優先度/chime/本文・区間snapshot/#93数値案内率を保持。Native dedup/cancel/retry/focus/recovery。旧deep links/dirty guard/停止操作/Top往復を確認|
|B5 #118完了判定|固定SHA独立レビュー、全体回帰、未受入条件の台帳化|同責務は共有関数へ到達、例外の理由を残す。必須実機が未完ならIssue Closeしない。#119開始条件としてPMへ達成状況と残る実機条件を報告|
|C1 #119 機能展開|PACE/目標/時計/ラップ/騒音/診断、履歴編集・ごみ箱・group・分析・Export/backupを共通機能として有効化|上表のCycling未提供全行を受入チェックリスト化。速度表示だけを理由にペース貯金を削除しない。種目別設定の再起動保持/backup誤種目拒否/旧map=false,trueから#117の軌跡閲覧|
|C2 cloud|既存Running wire format/pathを維持したCycling namespace/queue/envelope設計|まずemulator・合成データで衝突/offline再送/競合/restoreを確認。実クラウドschema/rules変更・実送信はPM承認境界。未承認を「機能不要」としない|
|D/E 総合・Test|全自動テスト/Native/型Lint/独立review、署名・v40競合・EAS枠確認|既存731 JS/257 Nativeは基準証跡。変更段階はfocused、統合点で全体。95分/180分合成、実機背景/画面OFF/音声/障害復旧とPC成功を別記。v39保全、端末更新/別ビルド方式/Productionは別承認|

## 必須反例・データ保全

1. 同一id、異なるkindのCRUD/設定/backup/queue/音声IDが非干渉。invalid kind/unknown envelope/future versionはfail-closed。
2. START競合、権限待ちのmode変更、STOP中のSTART、旧task配送、世代変更、Native control read/lease/release失敗、FIFO上限/timeout/プロセス消失を区別。無断lease期限解放禁止。
3. Running Productionの旧points経路とTest observations経路を両方baseline比較。既存GPS/Auto Stop閾値を「共通化のため」に緩和しない。#93正常連続・5秒GPS・遅延/欠測回復/停止再開/180分で区間数値率・累計数値率を別に確認。
4. 元データは読み取り専用の端末backup→PC copyで検証。DB/WAL、RKStorage、設定、グループ、保護、ごみ箱、診断・マーカーを含む。保持期限purge/既存データ復元/移行は実行しない。
5. 地図は背景通信OFFならタイル要求0、GPSなし/通信不可/大規模pagedデータでも元GPSを変更しない。旧Running地図ON/OFFは保持、Cycling旧map値は互換読取のみ。

## PM判断が必要な点

- #118に明記された設計提出→実装承認ゲート。この一括指示はそのゲートを明示的に維持しているため、固定SHA独立設計レビューを提出して承認を求める。
- Cycling cloudのremote namespace/rules/envelope。既存Production pathや実ユーザーcloudを変更せず、emulator設計後に別途承認が必要。ローカル共通化を先行でき、全機能一覧からcloudを除外しない。
  既存`firebaseTransport`/`firebasePagedTransport`はRunning collectionを列挙するため、同じcollectionにCyclingをID prefixだけで追加する案も旧クライアントからの混入を防げない。種目別collectionとその権限規則を提案対象とし、未承認の本番書込みはしない。
- #118「完了後」の#119開始と、必須実機受入が残る場合の扱い。実装・自動試験・レビュー完了をClose/実機受入と同一視しない。
- v40は候補であり未予約・未ビルド。12月3日時点のEAS枠/他のversionCodeをリリース時に確認。v39限定のローカルビルド/更新許可を流用しない。

現時点: 監査・計画作成。製品実装、自動テスト再実行、端末操作、main統合、Issue Close、Test v40作成は未実施。

## 独立設計レビュー補足（a48fec4、Phase A限定APPROVEDのMinor対応）

- `repositories/history-display.ts: createHistoryDisplaySettings(store,key)` と `historyElapsed` は既に共有可能なfactory/純関数。Cyclingは現時点で切替UIを提供していない。既存factoryを再利用し、Running初期timestamps・元日時不変・種目別store/keyを維持する。
- 音声追跡・出力も#119対象に含める。`services/compact-voice-log.ts`、`domain/voice-log.ts`、`services/run-export.ts: exportVoiceLog`、`components/compact-voice-diagnostics.tsx`とRunning診断画面を共通contextへ接続する。ログ取得/フィルタ/共有の対象kindを固定し、片方の音声履歴を他方として表示しない。
- PACE/目標/復元/グループの内部で呼ぶ`effectiveRun`・movement inference・品質/補間処理までpolicyを到達させる。保存距離だけの比較では不十分。`pace-workout.ts`の設定検証は現状120〜1800秒/km等のRunning範囲を持つため、Cyclingでの適用範囲はprofileで分け、Runningの検証を一括で緩めない。旧保存値の読取互換も試験する。
- Test専用Native診断の接続対象は`modules/run-announcer/android/src/main/java/app/runjourney/announcer/`の`SensorDiagnostics/SensorReadiness/SensorJournal/SensorTiming`、`RunMarkerService/MarkerAcceptance/MarkerAcknowledgement/MarkerLog`、`DiagnosticFeedback/DiagnosticAudit`。既存ファイル・鍵・seal・ACKを保全して用途識別を接続する。

既存focused suiteとの対応（`src/utils/__tests__/`、列挙は追加試験の代替ではない）:

|移行/機能|再利用する既存試験|
|---|---|
|B1 GPS/profile|gps-observation、activity-distance-policy、running-session-routing、cycling-service|
|B2 recorder/STOP/復旧|stop-service、cycling-recorder、measurement-sessions、measurement-recovery-runtime、measurement-input-buffer、measurement-ownership、run-recovery|
|B3 settings/history/backup|history-display、history-groups、history-groups-ui、run-backup、native-cloud-sync、backup-upload。同ID/同keyの2DB対照を追加|
|B4/C1 voice/goal/PACE|pace-workout、pace-workout-persistence、pace-periodic、pace-periodic-voice、pace-quality-baseline、finish-goal、run-goal-change、goal-cues、goal-cue-integration、compact-voice-log、voice-recovery|
|#117/map/UI|route-preview、route-map-html、route-map-ui、run-screen、history-ui。旧map両値/点なし/tiles通信0を追加|
|Native/診断|既存MeasurementOwnership/MeasurementVoiceBinding、periodic queue/ledger、SensorJournal/SensorTiming、MarkerAcceptance/DiagnosticFeedback系JUnit。実センサー・物理押下・聴取は別受入|

固定a48fec4はCritical/Majorなし、独立承認は設計方針のみ。上記補足後のHEADと製品実装・実機受入を混同せず、PMへ実装承認を求める。
