# F7 current feature rollout check — 2026-12-12

Checked code: main bff8ddc (F4 merged), with F6 local preparation 802d5bf independently approved and merged in main 040d93c. This is a current-state supplement; historical audit/plan entries are retained. No new structural refactoring is proposed.

| Existing Running feature | Shared implementation / fixed Cycling connection | Technical status / evidence |
|---|---|---|
| START, STOP, break/resume, finish retry | createActivityService; CyclingService; CyclingRepository.repository | Connected; activity-service/cycling-service/activity-location-delivery tests |
| OS GPS/background task, buffering, recovery, exclusive purpose | createActivityGps, MeasurementSessions, cycling-location-task, measurement ownership | Connected; activity-gps/location-delivery/measurement-recovery-runtime; physical OFF/Doze/kill pending |
| Distance, active/wall time, speed/pace | shared run-model, analysis utilities, profile distance/pace | Connected; Running existing limits retained, Cycling policy tests include >45km/h |
| Auto Stop | same detector with profile engineering speed limit, independent feature setting | Connected; no new threshold algorithm, real Cycling accuracy unaccepted |
| Goal, change, auto finish, pre-START summary | shared finish-goal/settings, createFinishClock, goal editor | Connected; F1/F2 tests, physical clock/background acceptance pending |
| PACE periodic snapshot and savings/delay | shared pace-periodic/evidence/activity-voice; Cycling pace policy | Connected; cycling-shared-voice verifies six numeric interval/cumulative notices, #93 prior 180min evidence retained; #145/#146 not investigated |
| Start/end, stop/resume, lap/five-minute voice | createActivityVoice, shared format/queue; CyclingVoice scoped binding | Connected; existing priority rules, Running regression and Cycling voice tests; listening pending |
| Current-time, approach/turnaround/countdown | same clock settings/goal cues/Native queue with purpose+generation | Connected; fixed-period/settings/cue tests, actual Bluetooth/OFF pending |
| Noise-linked audio, preview, voice preferences | common adaptive-audio and purpose lease; Cycling storage/voice preferences | Connected; no other-purpose microphone stop, actual gain/audibility/battery unaccepted |
| History/detail/summary/time display | shared running screens through ActivityRuntimeProvider, fixed Cycling repository | Connected; same-ID SQLite UI canary tests; no Running fallback |
| GPS route/map and OFF gate | shared route map screen/entry/settings | Connected; OFF prevents reads, failed settings are not treated as OFF; #117 simplification deferred |
| History groups and editing | shared history-groups repository/screens | Connected; independent storage and same-ID/group UI tests |
| Trash/protection/restore/deletion | same repository/SQL/UI with fixed store | Connected; shared retention behavior unchanged; only synthetic tests mutate data |
| Stop interval correction, GPS reanalysis | shared run-detail/run-recovery, policy-bound repository | Connected; original GPS/time retained by shared mechanisms; recovery tests |
| Pace/lap analysis and experimental recovery advice | shared PaceWorkoutReport/RecoveryExperiment, runtime repository/profile/settings | Connected; no external AI; analysis-policy and UI tests; practical sport suitability unaccepted |
| Settings persistence and feature controls | CyclingActivitySettings + shared panels | Connected; independent DB/settings, unknown fields retained; full settings and reload tests |
| Encrypted GPS diagnostic, seal/read/replay, device probes | shared recorder/Native Store and factory readers; Cycling ports/root/key | Connected; PR150 full review, independent 62 focused Native + earlier299/45; physical Keystore pending |
| Accel/gyro, protocol labels, MediaSession/OpenComm2 ACK feedback | same SensorDiagnosticEngine/MarkerService with purpose/session | Connected; stale ACK rejected; physical keys, BT and samples pending |
| Diagnostic/voice export | shared diagnostic screen, fixed voice IDs/ports and createRunExport | Connected; synthetic logs only, no raw data published |
| Backup/import/export/share | common codec/storage/transfer; Cycling envelope | Connected; PR149 review, both-purpose maintenance gate; physical share/kill pending |
| Cloud Auth/manual queue/paged upload/read | same transport/queue; local-only Cycling source/key/root (PR151, independent approval) | LOCAL PREPARATION ONLY. Actual Cycling cloud/UI remains disabled pending separate approval; full #119 cloud parity not claimed |
| TOP entry, integrated history/summary, generic non-save | existing activity environment/profile/session/read-only aggregation | Already connected; navigation/aggregate/isolation tests reused; not reimplemented |

## Outcome and remaining gate

No additional non-cloud Android feature omitted by a Cycling capability flag was found in these runtime/screens. This is a code/evidence check, not proof of real-device behavior. Cloud is an explicit unprovided feature, not silently waived. Diagnostic availability also requires the new Native API; older APKs fail closed and are not made compatible by JS alone.

Future/unimplemented Running issues are not newly implemented here. #117 remains deferred; #144/#145/#146 retain their approved later order. No new performance/UI abstraction work is added.

Before claiming M2 full completion: retain actual-cloud limitation and obtain PM direction at that boundary, complete final regression/fixed-SHA independent review, then approved v40 build and physical acceptance. #118/#119 remain Open. Test success does not authorize a device update or close the issues.
