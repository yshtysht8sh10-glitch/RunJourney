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
