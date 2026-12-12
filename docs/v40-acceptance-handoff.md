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

## Read-only release-coordinator check

Frozen v38/v39 APKs exist and match expected SHA256 (release coordinator verification):
- v38: `91d21a12ed9c8a6c711f648dd6cc5723dabd2da48e3de24b10f7f70b2a5b7d34`
- v39: `af3a98e14c3497ea0162d9041656716b7b6787b66ca1d79dae5de84a79ccb54d`

Test-only generated versionCode is prepared as40 in the existing config plugin. Production/Pace version behavior is unchanged. `sensorTest` is the existing arm64 StandaloneTest profile, enables sensor diagnostics and inherits marker enablement from `sqliteTest`; no new real-cloud flag is enabled. This source preparation is not an APK build.

EAS account read-only check reported Android0/15 used,15 available. Current `withoutCredentials:true` plus debug signing does not guarantee the existing Test certificate on an EAS builder. Existing key upload is unapproved. PM has been asked about a v40-only local Gradle exception; previous v39 exception is not reused. No build may start before this boundary is resolved. No certificate/key material was exported.

## F5 process-death acceptance: separate mandatory case

This case is distinct from ordinary measurement recovery and is still unaccepted. Use only a disposable synthetic fixture with isolated database files and diagnostic directories; never restore into, clear or replace existing Running/Cycling stores. If that isolated fixture is unavailable on the Test device, defer this case explicitly instead of using live data.

Test both purposes, independently, at these checkpoints: (a) before SQLite restore/import commit, (b) immediately after commit but before the fresh draft read / Native ownership binding ACK, and (c) immediately after the binding ACK before the maintenance lock release. Force process termination in the isolated fixture, then relaunch the same fixture.

Expected: SQLite is atomic (old or fully committed state, no partial restore); committed synthetic draft purpose/DB/id/start is reconciled before any competing START; no stale lock or late ACK routes data to the other sport; RUN/GPS source is not silently deleted/restored; authenticated diagnostic files are preserved. Record which checkpoint was actually reached, owner/draft identities and post-restart synthetic DB hashes. Check both sports' immutable pre/post canaries. Never treat a generic restart or a PC simulation as evidence for these physical timing windows. Any unavailable timing hook/checkpoint remains untested and the related acceptance condition stays open.
