#!/usr/bin/env bash
#
# scripts/api-url.sh — work out the address the app should use for the
# carpe server, and print it.
#
# The emulator and a physical phone reach the server by different addresses:
#
#   emulator  10.0.2.2   the QEMU host gateway
#   phone     <LAN IP>   this machine's address on the network it is on
#
# Usage:
#   scripts/api-url.sh emulator   # prints http://10.0.2.2:8080
#   scripts/api-url.sh phone      # prints http://<this machine's LAN IP>:8080
#   scripts/api-url.sh            # prints the detected LAN address
#
set -uo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PORT="${PORT:-8080}"

case "${1:-}" in
  emulator)
    echo "http://10.0.2.2:$PORT"
    ;;

  phone)
    ip="$("$SCRIPT_DIR/lan-ip.sh")"
    if [[ -z "$ip" ]]; then
      echo "carpe: no LAN address found — is this machine on a network?" >&2
      echo "carpe: connect to Wi-Fi or a hotspot, then try again" >&2
      exit 1
    fi
    echo "http://$ip:$PORT"
    ;;

  '')
    "$SCRIPT_DIR/lan-ip.sh"
    ;;

  *)
    echo "usage: $(basename "$0") [emulator|phone]" >&2
    exit 1
    ;;
esac
