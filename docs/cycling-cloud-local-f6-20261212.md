# F6: Cycling cloud local/emulator preparation

Status: implementation prepared; fixed-SHA review pending. Actual cloud support remains unavailable.

## Fixed boundaries

- Running keeps `runjourney/{uid}/pagedRuns` and `pageBlobs`, the existing wire format, queue key and production configuration. `firestore.runjourney.rules` is unchanged.
- Cycling uses the same paged transport and durable queue implementation with `runjourney-cycling/{uid}/pagedRuns` and `pageBlobs`, its own SQLite source/settings storage and `@runjourney/cycling/sync/paged-v2` queue prefix. IDs alone never select a sport.
- Cycling's exported client accepts emulator mode and loopback hosts only. Its transport requires a Firestore instance actually connected by the emulator factory in this module. Production or pre-existing unverified app instances fail closed before transport I/O.
- `firebase.cycling-local.json` selects separate local-only rules. Never deploy these rules to a real project under this approval. Existing deploy config/rules are untouched.
- Cycling cloud UI/profile stays disabled. This preparation does not authorize production login, actual data upload, remote restoration, or a claim that all #119 cloud features are delivered. Running's existing cloud UI remains available.

## Verification

- Disposable PC SQLite and Auth/Firestore emulators, project `demo-runjourney`, bound to loopback. Same record ID in two stores; different manifests remain in separate collections; retry queue survives reconstruction; metadata/GPS pages authenticate through the existing hashes; foreign-owner reads and deletes denied; both source snapshots unchanged.
- Existing Running emulator integration: both cases passed, including 24h / 17,281 synthetic GPS, resumable pages, metadata-only list, owner rules. This was the combined run where the new test initially had an incorrect assertion against the input distance rather than SQLite's authoritative recomputed summary. The new test now checks the saved source summary; that isolated rerun passed. No distance calculation code changed.
- Focused JS: 3 suites / 10 tests passed; typecheck and lint passed. Native evidence is reused because this change contains no Native code.
- No user DB/device/GPS/keys/backups or actual cloud have been read or sent. Synthetic emulator identities and payloads only. OS background behavior and actual cloud are not verified here.

## Remaining limitations / handoff

Actual Cycling cloud rules deployment, remote environment validation, real authentication/upload/download and user-facing enablement require separate PM approval. Do not present this local preparation as full cloud parity. Existing immutable remote records reject destructive deletion; source deletion does not delete remote history (unchanged shared protocol behavior). F7 must retain these explicit limitations rather than silently excluding cloud.

Reproduce locally with a cached Firebase CLI or the project's normal CLI invocation:

`firebase emulators:exec --only auth,firestore --project demo-runjourney --config firebase.cycling-local.json "node --test scripts/cycling-sync-emulator.test.cjs scripts/sync-emulator.test.cjs"`

Do not run deploy or use real project IDs. No APK or device operation is included.
