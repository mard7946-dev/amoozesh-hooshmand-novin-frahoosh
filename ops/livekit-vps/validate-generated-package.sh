#!/usr/bin/env bash
set -Eeuo pipefail

usage() {
  echo "Usage: $0 <primary-livekit-domain> <generated-output-directory>" >&2
  exit 2
}

[[ $# -eq 2 ]] || usage
primary_domain="$1"
bundle_dir="$2"

[[ "$primary_domain" =~ ^([A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+[A-Za-z]{2,63}$ ]] || {
  echo "ERROR: primary domain is not a valid DNS hostname." >&2
  exit 1
}
[[ -d "$bundle_dir" ]] || {
  echo "ERROR: generated output directory does not exist." >&2
  exit 1
}

for file in livekit.yaml caddy.yaml docker-compose.yaml redis.conf; do
  [[ -s "$bundle_dir/$file" ]] || {
    echo "ERROR: required generated file is missing or empty: $file" >&2
    exit 1
  }
done

startup_file=""
for candidate in "$bundle_dir/init_script.sh" "$bundle_dir/cloud_init.ubuntu.yaml" "$bundle_dir/cloud_init.amazon.yaml"; do
  if [[ -s "$candidate" ]]; then startup_file="$candidate"; break; fi
done
[[ -n "$startup_file" ]] || {
  echo "ERROR: no supported startup script was generated." >&2
  exit 1
}

ruby - "$primary_domain" "$bundle_dir" "$startup_file" <<'RUBY'
require "yaml"

primary, dir, startup = ARGV
def fail!(message)
  warn "ERROR: #{message}"
  exit 1
end

begin
  livekit = YAML.safe_load_file(File.join(dir, "livekit.yaml"), permitted_classes: [], aliases: false)
  compose = YAML.safe_load_file(File.join(dir, "docker-compose.yaml"), permitted_classes: [], aliases: false)
  caddy_text = File.read(File.join(dir, "caddy.yaml"))
rescue StandardError => e
  fail!("generated YAML could not be parsed (#{e.class}).")
end

fail!("LiveKit config must use port 7880.") unless livekit["port"] == 7880
rtc = livekit["rtc"] || {}
fail!("external IP discovery must be enabled.") unless rtc["use_external_ip"] == true
fail!("WebRTC TCP port must be 7881.") unless rtc["tcp_port"] == 7881
fail!("UDP media range must be 50000-60000.") unless rtc["port_range_start"] == 50000 && rtc["port_range_end"] == 60000

turn = livekit["turn"] || {}
fail!("TURN must be enabled.") unless turn["enabled"] == true
turn_domain = turn["domain"].to_s
fail!("TURN must use a separate valid hostname.") if turn_domain.empty? || turn_domain == primary
fail!("TURN TLS must be configured.") unless turn["tls_port"].to_i.positive?
fail!("TURN UDP must be configured.") unless turn["udp_port"].to_i.positive?

keys = livekit["keys"]
fail!("LiveKit API key/secret pair is missing.") unless keys.is_a?(Hash) && keys.length == 1
api_key, api_secret = keys.first
fail!("LiveKit API key/secret pair is incomplete or still a placeholder.") if api_key.to_s.empty? || api_secret.to_s.length < 32 || api_secret.to_s.match?(/secret|change.?me|placeholder/i)

services = compose.dig("services") || {}
%w[livekit caddy redis].each do |service|
  fail!("docker-compose service '#{service}' is missing.") unless services[service].is_a?(Hash)
  fail!("service '#{service}' must use host networking for WebRTC.") unless services[service]["network_mode"] == "host"
end
livekit_image = services.dig("livekit", "image").to_s
fail!("LiveKit image must be version-pinned; 'latest' is not accepted.") unless livekit_image.match?(%r{\Alivekit/livekit-server:v?\d+(?:\.\d+){1,2}\z})
fail!("Caddy Layer 4 image is missing.") unless services.dig("caddy", "image").to_s.start_with?("livekit/caddyl4")

fail!("Caddy Layer 4 TLS routing is missing.") unless caddy_text.include?("layer4") && caddy_text.include?(primary) && caddy_text.include?(turn_domain)
startup_text = File.read(startup)
fail!("startup script does not install/start the generated LiveKit service.") unless startup_text.include?("livekit-docker") && startup_text.match?(/systemctl.*start/s)

puts "PASS: official LiveKit package structure and production network settings validated."
puts "Primary and TURN domains are distinct and present; secrets were not displayed."
puts "Selected LiveKit image: #{livekit_image}"
RUBY
