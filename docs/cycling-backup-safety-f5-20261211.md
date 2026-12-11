# F5 Cyclingバックアップ・復元安全条件

対象: #119 / PR #149。Running DBスキーマ・保存形式は変更しない。実機・実クラウド操作なし。

## 境界

- 専用outer format/activity/versionと内外SHA-256を検証。SHAは破損検出であり暗号化・鍵付き認証ではない。
- 既知Cycling aggregate設定は既存validatorで検証し、不正JSON/型をexport/decodeで拒否。欠落キーは従来default。未知キー/未知フィールドは再serializeせず保持する。
- 共通repositoryのrestore/importに同一guardを注入し、Running/Cycling両facadeへ固定競技で接続する。未使用の公開restoreBackup helperもRunning既定guardを通す。Running形式・通常計測は変更しない。

## PM承認済み排他

1. Native MeasurementOwnershipのmonitor下でidle検証とOS owner.lock取得を一体化。全用途の既存owner/leaseがあれば取得拒否。
2. OS lockのハンドルを保持し、monitorと所有権worker自体はbegin返答後に開放する。JS/SQL待ち中にmonitorを保持せず、completeもOS lockを再取得しない。
3. 保持中は同processの全所有権command/controlを拒否。別module/別tokenのcompleteも拒否。UIで拒否理由を表示する。
4. 両DBの未終了headerとGPS登録を読み取り確認。既存draft/不明登録があればSQL適用せずfail closed。
5. SQLite完了ACK後に対象競技DBの実draftを再読取。入力snapshotから推測せず、実draftのID/開始日時/終了状態をNative ownerへ永続化してからunlock。古いidle検査済みSTARTもclaim不可。
6. SQL失敗・読取失敗・Native ACK不明ではfinally unlockしない。module破棄時も解除しない。新規STARTは保護停止し、データを消去しないプロセス再起動と未終了記録確認を案内する。
7. プロセス終了ではOS lockが開放され、SQLiteがcommitまたはrollback済みに回復する。旧JSランタイムの検査結果も失われ、新ランタイムの既存reconcileが両DB実draftを照合する。commit後owner未確定でも復元draftを採用し別用途START拒否。owner確定後ACK消失なら保存済みownerを照合する。原本削除や自動移行による復旧は行わない。

追加の永続保守台帳は設けていない。この方式の可否は独立再レビュー対象。OSプロセス終了を伴う実端末検証はv40で未受入として管理する。

## 検証

- Native: 282件成功（announcer222/storage60）。idle/所有権取得競合、他instance/別module/誤token拒否、module破棄後保持、無効draft ACK保持、復元draftのowner先行確定・再構築、ended draftのSTOPPING保持を含む。
- JS関連8suite91件成功。その後、ACK不明時のメッセージ・START理由表示を追加し関連3suite28件成功。単純合算はしない。
- 合成SQLiteでcommit/rollback後の新JSランタイムreconcile、同ID二DB、原GPS/ごみ箱/設定/保護の不変性を確認。実OSプロセスkillや実ユーザーデータによる試験とは区別する。
- 実端末の大容量共有・メモリ・物理プロセス終了・音声・画面OFFは未検証。Test v40までIssue Open維持。

## 追加レビュー F5-X3 と適用範囲拡張

固定e3ee6e7で、START排他と設定検証は承認可能だが、guard外のRunning復元がCycling保守中にdraftをcommitできる独立反例が成立した。PMはRunning restore/importにも同じguardを適用する修正を承認。Native保守ticketにpurposeを固定し、完了ownerのpurpose/DBもticketから決定する。入力画面の現在選択には依存しない。

入口点検:
- 計測開始/adopt: MeasurementSessions → MeasurementOwnership.claim/claimSport。全purposeが同じNative owner.lock/保守mapを使用。
- UI snapshot復元/legacy import: 共通DataTransfer → 各runtime.repository.restoreSnapshot/importRuns → 同一guard。
- 公開restoreBackup helper: Running既定guard。アプリ内の呼出しはなく、PC SQLテストだけ明示的なテストguardを注入。
- SqliteStore.restore/importRunsは低水準のtransaction実装。アプリの通常復元入口から直接呼ばない。競技別DB固定repoのみがガード付きで呼ぶ。
- Productionの旧形式移行は既存の明示・空DB限定安全ゲートの別操作。変更・実行・許可追加をしない。
- readonly decode/preview/exportは保守lockなし。START/履歴/GPSの通常書込leaseは従来どおり。

追加検証: 実Running/Cycling repositoryとNode SQLiteによる復元同士の両方向競合、復元中legacy import拒否を確認。8suite62件成功、PC SQLite15件成功。SQL・UIの旧fixtureは低水準DBへの使い捨てseed、またはSQL専用guardを明示注入しており、Native排他/端末受入成功として数えない。NativeはRunning/Cycling目的固定の反例を追加し283件成功。実機受入は未完了。
