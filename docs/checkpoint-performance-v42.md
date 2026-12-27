# Test v42向け保存性能ログ

性能測定のみ。保存のSQL・順序・トランザクション数・整合性検証・距離計算・Schemaを変更しない。
Android `app.runjourney.mobile.test` だけ有効。Production/Pace/Debug/iOSは無効。
Running/Cyclingは同じcollectorとSqliteStore計測を使用する。APK作成・端末更新は別承認。

## 記録と照合

`SAVE_DRAFT_PERFORMANCE` / schema 1。`performance.now()`の単調時計で計時する。
wallAtはグラフの表示ラベルだけで、時間差計算に使わない。clockOriginWallAtとactivityCodeでJS寿命/競技を区別する。
単調時計の例外・逆行・非有限値はclockFaultsを記録し、その行は有効な時間集計から除外する。

- totalMs: saveDraftのsampling開始から終了まで。ログ出力・context収集は計測終了後。
- phases: setup、queue、initialize、BEGIN、transaction_body、header、recalculate、gps_verify、gps_match、gps_order、events、metadata、operations、header_update、COMMIT、ROLLBACK、diagnostics_prepare、diagnostics_write。
  この階層は排他的。phaseSumMs＋unattributedMsとtotalMsを照合する。
  setup/transaction_body/header等には分離していない補助処理も含まれる。
- details: SQL read/write/controlの非同期呼出～JS Promise完了、呼出数、canonical/hashの同期区間。
  **phasesの内側の時間なので、phasesと二重加算しない。** CPU専用時間ではない。
  canonical/hashは計測対象store内とrow stamping。safePaceMetadata内のJSON処理等は含まない。
- 内部のNative実行待ち・SQLiteロック・fsyncの個別分解は不可。BEGIN/COMMITの観測時間内に含まれる。
  外部のGPS FIFO待ち、LatestCheckpoint pending待ち、所有権acquire/release ACKは範囲外。
  従来STOP_CHECKPOINTの外側の時間とは開始/終了位置が異なる。
- gpsPoints/events: 保存対象snapshotの正確な累積件数。acceptedGpsTotalは原観測の受付累計で、Known=0なら未取得。
- context: 計測終了時の同一競技/ID/開始時刻のpendingReceipts/unappliedReceipts。
  保存barrier中ならbatchReceipts/rawGpsPointsも付く。これは**終了時の入力batch context**であり、snapshotへ全件反映されたという保証ではない。
  callbackに複数GPSが含まれ、rawGpsPointsには重複/不適格な入力も含み得る。値欠落は未計測であり0と扱わない。
- outcome: 0=成功、1=保存失敗、2=RUN保存成功・診断保存警告。既存の失敗処理を変更しない。

## 負荷・容量・安全

詳細計時は1RUN/1storeで最大10秒に1回。対象外checkpointはcollectorを作らず、skippedで間引き数を示す。
行単位出力のみで、GPS点毎のログや追加SQLは発行しない。計時するhash/canonicalは元の関数を1回だけ実行する。
schema/phase/detail/contextはNativeで数値allowlistを再検証。SQL文・パラメータ・GPS座標・経路・鍵は含めない。
既存CompactVoiceTrace（Test専用）の8MiB/RUN・64MiB全体・256RUN上限を変更しない。
他のcompact診断と容量を共有する。上限到達・dropped/incompleteを確認し、全区間取得を保証しない。
ログ例外はRUN保存の成功/失敗を置換しない。端末上の実測負荷・I/O・電池はv42受入時に確認する。

## 実走後の私有解析

`node scripts/analyze-save-performance.cjs INPUT.ndjson NEW-private-output-directory`

compact NDJSON、通常のtimestamp-tab NDJSON、JSON配列/entriesを受け付け、64MiB以下に制限する。
新規出力先にseries.csv（時系列描画用）とsummary.json（中央値/p95/最大/点数とのPearson相関）を作る。
p95はnearest-rank。時計異常/保存警告/失敗行を成功時間の集計へ混ぜない。
相関は因果関係ではない。サンプル行数と間引き数を提示し、全checkpointの分布と混同しない。
元ログ・原GPS・実走CSV/グラフをGitHub/CIへ送信しない。
