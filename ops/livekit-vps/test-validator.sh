#!/usr/bin/env bash
set -Eeuo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
BUNDLE="$TMP/livekit.example.org"
mkdir -p "$BUNDLE"

cat > "$BUNDLE/livekit.yaml" <<'YAML'
port: 7880
rtc:
  tcp_port: 7881
  port_range_start: 50000
  port_range_end: 60000
  use_external_ip: true
turn:
  enabled: true
  domain: turn.example.org
  tls_port: 5349
  udp_port: 3478
keys:
  API_test_key: "a-long-fake-test-credential-value-that-is-not-real-000000000000"
YAML

cat > "$BUNDLE/caddy.yaml" <<'YAML'
apps:
  tls:
    certificates:
      automate:
        - livekit.example.org
        - turn.example.org
  layer4:
    servers:
      main:
        listen: [":443"]
YAML

cat > "$BUNDLE/docker-compose.yaml" <<'YAML'
services:
  caddy:
    image: livekit/caddyl4
    network_mode: host
  livekit:
    image: livekit/livekit-server:v1.9.0
    network_mode: host
  redis:
    image: redis:7-alpine
    network_mode: host
YAML

cat > "$BUNDLE/redis.conf" <<'CONF'
bind 127.0.0.1 ::1
protected-mode yes
port 6379
CONF
cat > "$BUNDLE/init_script.sh" <<'SH'
#!/bin/sh
systemctl enable livekit-docker
systemctl start livekit-docker
SH

bash "$ROOT/validate-generated-package.sh" livekit.example.org "$BUNDLE" >/dev/null

# A production package with an unpinned image must be rejected.
sed -i 's/livekit-server:v1.9.0/livekit-server:latest/' "$BUNDLE/docker-compose.yaml"
if bash "$ROOT/validate-generated-package.sh" livekit.example.org "$BUNDLE" >/dev/null 2>&1; then
  echo "FAIL: validator accepted an unpinned LiveKit image." >&2
  exit 1
fi

echo "PASS: LiveKit VPS package validator accepts a valid fixture and rejects unsafe image tags."
