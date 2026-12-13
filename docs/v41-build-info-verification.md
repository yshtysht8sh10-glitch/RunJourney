# Installed build identity / Test v41 preparation

Scope: display/config/tests only, based on main24a58e3. No APK build or device operation is authorized by this change.

- `BuildInfo` reads installed versionCode/versionName/applicationId from expo-application. No JS config fallback or inferred historical version. Unknown identity/values remain explicit.
- TOP's navigator-level, non-scrolling header reuses the same component used by the shared Running/Cycling measurement/history screens. Header height follows its content, including font scaling; actual Android appearance is still unaccepted.
- Git metadata is a commit only. Diagnostic flags are separate booleans, displayed as whitelisted, version-free feature labels. Legacy suffixes are omitted when rendering old metadata.
- Test versionCode is prepared as41 by the existing variant plugin. Production/Pace code and signing behavior are unchanged.
- Existing Native diagnostic/voice-log paths (including names with v37), keys, schemas, RUN/GPS/audio logic and data are unchanged.

Focused automated cases cover installed40 vs stale config37, missing Native values, Test/Production/unknown/Debug/Pace identities, all TOP tabs and assistant modes with a header outside mocked scroll content, actual shared Running/Cycling measurement rendering, generated Test41 and idempotence, and separate Git/features config. These are host rendering/config tests, not real-device visual acceptance.

## Required release check after separate build/update approval

1. Verify actual APK Manifest ID/code/name, signature, hash, embedded source and version-free feature metadata. Do not infer code from a filename or Git suffix.
2. After approved non-destructive update, compare the Manifest code/name with visible TOP/Running/Cycling labels. Every primary version must match the installed Native code. Confirm TOP remains visible while tab/assistant mode changes and page scrolling; check font scaling/layout on device.
3. Check Test vs Production/unknown classification without building Production. Preserve v38/v39/v40 frozen APKs. Do not reuse the v40 local Gradle exception for v41.
4. Keep #118/#119 Open and physical acceptance HOLD until PM/master decides otherwise. GPS/background/voice/physical-key acceptance remains separate. No existing log storage or data may be renamed/deleted to remove an old display label.
