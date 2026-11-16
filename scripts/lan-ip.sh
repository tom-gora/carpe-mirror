#!/usr/bin/env bash
#
# scripts/lan-ip.sh — print this machine's address on the local network.
#
# The phone needs to reach the carpe server over the LAN, so the app has to
# be told the host's address on whichever network it is currently on. That
# address changes: the house Wi-Fi, a phone hotspot, and USB tethering all
# give a different one.
#
# Prints the address, or nothing if there is none.
#
set -uo pipefail

# Pick the first global IPv4 that is not a loopback or a Docker bridge.
# Docker's bridges (172.17.x, 172.18.x, ...) are host-local only — a phone
# on the same Wi-Fi cannot reach them.
ip -4 -o addr show scope global 2>/dev/null \
  | awk '{
      iface = $2
      split($4, a, "/")
      addr = a[1]
      if (iface ~ /^(docker|br-|veth|virbr)/) next
      if (addr ~ /^172\.(1[7-9]|2[0-9]|3[01])\./) next
      if (addr ~ /^127\./) next
      print addr
      exit
    }'
