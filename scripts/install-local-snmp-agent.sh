#!/usr/bin/env bash
#
# Installs and configures a read-only SNMP agent (net-snmp `snmpd`) on the host
# running the NOC portal, so the portal can monitor its own server the same way
# it monitors every other device.
#
# The portal itself needs nothing installed to *poll* — the SNMP manager is part
# of the API server. This script is only for making this machine pollable.
#
#   printf '%s\n%s\n%s\n%s\n%s\n' COMMUNITY LISTEN_IP ALLOWED_SOURCE LOCATION CONTACT \
#     | sudo ./scripts/install-local-snmp-agent.sh
#
# Values arrive on stdin so the community secret never appears in the process
# list. The web action and this script both validate the payload before changing
# the host.

set -euo pipefail

mapfile -t INPUT
COMMUNITY="${INPUT[0]:-}"
LISTEN_ADDRESS="${INPUT[1]:-127.0.0.1}"
ALLOWED_SOURCE="${INPUT[2]:-127.0.0.1}"
LOCATION="${INPUT[3]:-}"
CONTACT="${INPUT[4]:-}"

if [[ ! "$COMMUNITY" =~ ^[A-Za-z0-9._@-]{8,200}$ ]]; then
  echo "Community must be 8-200 letters, numbers, dots, underscores, @ signs, or hyphens." >&2
  exit 64
fi

IPV4_RE='^([0-9]{1,3}\.){3}[0-9]{1,3}$'
SOURCE_RE='^([0-9]{1,3}\.){3}[0-9]{1,3}(/[0-9]{1,2})?$'
valid_ipv4() {
  local value="$1" octet
  local -a octets
  [[ "$value" =~ $IPV4_RE ]] || return 1
  IFS='.' read -r -a octets <<< "$value"
  for octet in "${octets[@]}"; do
    ((10#$octet <= 255)) || return 1
  done
}

SOURCE_ADDRESS="${ALLOWED_SOURCE%%/*}"
SOURCE_PREFIX=""
[[ "$ALLOWED_SOURCE" == */* ]] && SOURCE_PREFIX="${ALLOWED_SOURCE##*/}"
if ! valid_ipv4 "$LISTEN_ADDRESS" ||
  [[ ! "$ALLOWED_SOURCE" =~ $SOURCE_RE ]] ||
  ! valid_ipv4 "$SOURCE_ADDRESS" ||
  [[ -n "$SOURCE_PREFIX" && $((10#$SOURCE_PREFIX)) -gt 32 ]]; then
  echo "Listen address and allowed source must be IPv4 values." >&2
  exit 64
fi
if [[ "$LOCATION" == *$'\n'* || "$CONTACT" == *$'\n'* || ${#LOCATION} -gt 160 || ${#CONTACT} -gt 160 ]]; then
  echo "Location and contact must be single-line values up to 160 characters." >&2
  exit 64
fi

if [[ "${EUID}" -ne 0 ]]; then
  echo "This installs a system service; re-run it with sudo." >&2
  exit 77
fi

OS_ID="$(sed -n 's/^ID=//p' /etc/os-release 2>/dev/null | tr -d '"' | head -n 1)"
if [[ "$OS_ID" != "ubuntu" ]]; then
  echo "This automatic installer supports Ubuntu only." >&2
  exit 69
fi

install_agent() {
  apt-get update
  DEBIAN_FRONTEND=noninteractive apt-get install -y snmpd
}

CONFIG=/etc/snmp/snmpd.conf

install_agent

if [[ -f "$CONFIG" ]]; then
  cp "$CONFIG" "${CONFIG}.bak.$(date +%Y%m%d%H%M%S)"
  echo "Existing config backed up next to ${CONFIG}."
fi

TEMP_CONFIG="$(mktemp)"
trap 'rm -f "$TEMP_CONFIG"' EXIT
{
  printf '%s\n' '# Managed by noc-portal/scripts/install-local-snmp-agent.sh'
  printf 'agentAddress udp:%s:161\n' "$LISTEN_ADDRESS"
  printf 'rocommunity %s %s\n' "$COMMUNITY" "$ALLOWED_SOURCE"
  [[ -n "$LOCATION" ]] && printf 'sysLocation %s\n' "$LOCATION"
  [[ -n "$CONTACT" ]] && printf 'sysContact %s\n' "$CONTACT"
} > "$TEMP_CONFIG"
install -m 600 "$TEMP_CONFIG" "$CONFIG"

systemctl enable --now snmpd
systemctl restart snmpd

echo "snmpd is running on ${LISTEN_ADDRESS}:161."
