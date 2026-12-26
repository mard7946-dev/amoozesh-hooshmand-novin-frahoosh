#!/usr/bin/env bash
set -Eeuo pipefail

fail() {
  printf 'ERROR: %s\n' "$1" >&2
  exit 1
}

[[ "${FRAHOOSH_LOAD_TEST_TARGET:-}" == "isolated" ]] || fail "Set FRAHOOSH_LOAD_TEST_TARGET=isolated only for a dedicated non-production test server."
[[ "${FRAHOOSH_LOAD_TEST_CONFIRM:-}" == "YES" ]] || fail "Set FRAHOOSH_LOAD_TEST_CONFIRM=YES after obtaining approval to generate synthetic media traffic."
command -v lk >/dev/null 2>&1 || fail "LiveKit CLI (lk) is not installed."
[[ "${LIVEKIT_URL:-}" =~ ^wss://[^/]+/?$ ]] || fail "LIVEKIT_URL must be a WSS URL for the isolated test server."
[[ -n "${LIVEKIT_API_KEY:-}" ]] || fail "LIVEKIT_API_KEY is required."
[[ -n "${LIVEKIT_API_SECRET:-}" ]] || fail "LIVEKIT_API_SECRET is required."

DURATION="${FRAHOOSH_LOAD_TEST_DURATION:-50m}"
RATE="${FRAHOOSH_LOAD_TEST_RAMP_PER_SECOND:-2}"
[[ "$DURATION" =~ ^[1-9][0-9]*(s|m|h)$ ]] || fail "Duration must be a positive integer followed by s, m, or h."
[[ "$RATE" =~ ^([1-9]|10)$ ]] || fail "Ramp rate must be between 1 and 10 participants per second."

export LIVEKIT_LEGACY_AUTH=1
RUN_ID="$(date -u +%Y%m%d%H%M%S)-$$"
LOG_DIR="$(mktemp -d "${TMPDIR:-/tmp}/frahoosh-livekit-load.XXXXXX")"
PIDS=()
NAMES=(group-1 group-2 group-3)
SUBSCRIBERS=(83 82 77)

cleanup() {
  local pid
  for pid in "${PIDS[@]:-}"; do
    if kill -0 "$pid" 2>/dev/null; then
      kill "$pid" 2>/dev/null || true
    fi
  done
  rm -rf "$LOG_DIR"
}
trap cleanup EXIT INT TERM

printf 'Starting three isolated synthetic LiveKit room tests.\n'
printf 'Target: %s | Duration: %s | Ramp: %s participants/second per room\n' "${LIVEKIT_URL}" "$DURATION" "$RATE"
printf 'Expected totals: group 1 = 84, group 2 = 83, group 3 = 78 (245 participants).\n'
printf 'The load generator must run on a separate machine, not on either production server.\n'

for i in 0 1 2; do
  room="frahoosh-loadtest-${RUN_ID}-${NAMES[$i]}"
  log_file="$LOG_DIR/${NAMES[$i]}.log"
  (
    lk perf load-test \
      --room "$room" \
      --audio-publishers 1 \
      --video-publishers 1 \
      --subscribers "${SUBSCRIBERS[$i]}" \
      --duration "$DURATION" \
      --num-per-second "$RATE" \
      --layout speaker \
      --identity-prefix "frahoosh-${RUN_ID}-${NAMES[$i]}"
  ) >"$log_file" 2>&1 &
  PIDS+=("$!")
done

status=0
for i in 0 1 2; do
  if wait "${PIDS[$i]}"; then
    printf '\n--- %s: PASS ---\n' "${NAMES[$i]}"
  else
    code=$?
    printf '\n--- %s: FAIL (exit %s) ---\n' "${NAMES[$i]}" "$code"
    status=1
  fi
  if [[ -s "$LOG_DIR/${NAMES[$i]}.log" ]]; then
    tail -n 60 "$LOG_DIR/${NAMES[$i]}.log"
  fi
done

exit "$status"
