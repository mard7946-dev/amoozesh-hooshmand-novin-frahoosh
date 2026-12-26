#!/usr/bin/env bash
set -Eeuo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
mkdir -p "$TMP/bin"
cat > "$TMP/bin/lk" <<'MOCK'
#!/usr/bin/env bash
printf '%s\n' "$*" >> "$MOCK_LK_LOG"
printf 'mock completed\n'
MOCK
chmod +x "$TMP/bin/lk"

# Safety guard: the test must refuse to run without explicit isolated-target confirmation.
if PATH="$TMP/bin:$PATH" LIVEKIT_URL="wss://test.example.invalid" LIVEKIT_API_KEY=test-key LIVEKIT_API_SECRET=test-secret MOCK_LK_LOG="$TMP/guard.log" \
  bash "$ROOT/run-three-group-load-test.sh" >/dev/null 2>&1; then
  echo "FAIL: missing safety confirmation was accepted." >&2
  exit 1
fi
[[ ! -e "$TMP/guard.log" ]] || { echo "FAIL: CLI ran before safety confirmation." >&2; exit 1; }

PATH="$TMP/bin:$PATH" \
LIVEKIT_URL="wss://test.example.invalid" \
LIVEKIT_API_KEY="synthetic-test-key" \
LIVEKIT_API_SECRET="synthetic-test-secret-not-real" \
FRAHOOSH_LOAD_TEST_TARGET=isolated \
FRAHOOSH_LOAD_TEST_CONFIRM=YES \
FRAHOOSH_LOAD_TEST_DURATION=3s \
FRAHOOSH_LOAD_TEST_RAMP_PER_SECOND=2 \
MOCK_LK_LOG="$TMP/commands.log" \
bash "$ROOT/run-three-group-load-test.sh" >/dev/null

[[ "$(wc -l < "$TMP/commands.log")" -eq 3 ]] || { echo "FAIL: expected three concurrent room commands." >&2; exit 1; }
grep -q -- '--subscribers 83' "$TMP/commands.log"
grep -q -- '--subscribers 82' "$TMP/commands.log"
grep -q -- '--subscribers 77' "$TMP/commands.log"
grep -q -- '--audio-publishers 1 --video-publishers 1' "$TMP/commands.log"
! grep -q 'synthetic-test-secret-not-real' "$TMP/commands.log"
echo "PASS: three-room load profile, participant counts, and safety guards validated."
