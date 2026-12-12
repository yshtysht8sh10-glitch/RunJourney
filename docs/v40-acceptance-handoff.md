# v40 integrated acceptance handoff (preparation only)

Final source SHA, APK and build method are not yet selected/approved. No instruction here authorizes installation or real-cloud access. #118/#119 stay Open until acceptance. Cycling's actual cloud feature is explicitly unavailable under current local-only approval.

## Before an approved build/update

1. Complete fixed-SHA review, main integration and final regression. Record exact source, profile flags, code40/version and applicationId `app.runjourney.mobile.test`; preserve the existing Test certificate. Confirm code40 has not been consumed by a different release.
2. Release coordinator checks EAS availability under existing policy. Do not reuse old local-Gradle exceptions. Obtain separate approval if a different build method is necessary. Never emit key material.
3. Freeze v38/v39 APKs; save v40 under a new name. Verify APK applicationId, certificate, code, embedded source and SHA256 before any install.
4. Device update requires separate approval and RUN-not-active confirmation. Take a non-destructive private backup of Running/Cycling SQLite (+WAL/SHM as appropriate), settings, GPS, groups, protection/trash and all diagnostic/marker files. Store manifest/counts/hashes locally; no raw data or backups in Git/CI.
5. Compare pre/post signed replacement update (`adb install -r` only after approval). Do not uninstall, clear, migrate, restore, delete or trigger trash expiry for cleanup. Stop if an unexpected data difference appears.

## Physical acceptance (master cooperation, postponed until requested)

- Existing Running history/settings/map/data remain available; same-ID Cycling record cannot select or alter Running.
- Normal START/STOP/save, manual break, Auto Stop, screen OFF/background/Doze, navigation/Top return, safe interruption recovery, and purpose exclusion on both sports.
- PACE #93: normal running numeric interval + total distance + cumulative savings/delay continuously, separately log partial-data conditions. Do not investigate or claim #145/#146 fixed.
- Clock: Bluetooth/OFF, playback-time current clock, queue conflict, failed persistent write recovery and duplicate prevention. Distinguish generation/ACK/start/completion from actual listening.
- Cycling goals/auto finish/turnaround/countdown, 5-minute speed-centered report, noise setting/permissions. User audibility is independent from computed gain.
- Test diagnostics: both real sensor sample counts increase; RECORDING follows actual samples; OpenComm2 physical4 presses yield2 BEGIN/END pairs, each save ACK followed by correct speech, ON/OFF screen. Read/seal/authenticate/replay files afterward; record every refusal/failure. Synthetic ADB results are not physical success.
- Existing DB/settings/GPS/trash/groups/protection and November diagnostic files remain unchanged except explicitly created test records/new logs. No automatic cleanup of test records.
- Report separately: code implemented / automated / independent review / main / built / installed / physical accepted / Production (not authorized).

## Result template

For every case record sourceSHA/APKhash/device/build/profile, input type (synthetic vs physical), expected/actual result, evidence path, data-diff outcome, unresolved risk. Never include coordinates, route, private backup or key in public reports. Physical tests unavailable or skipped remain unaccepted.
