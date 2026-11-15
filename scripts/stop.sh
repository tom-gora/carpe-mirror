#!/usr/bin/env bash
#
# scripts/stop.sh — stop the carpe dev environment.
#
# Tears down both sides:
#
#   - the Go server (found by the port it listens on)
#   - Metro + run.sh
#   - the Android emulator
#
# Everything is stopped by identity (port, process name, adb serial), so it
# works no matter which pane things were started from.
#
set -uo pipefail

PROJECT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ADB="${ANDROID_HOME:-$HOME/.local/share/android-sdk}/platform-tools/adb"
[[ -x "$ADB" ]] || ADB="$(command -v adb || true)"

stopped=0

note() { printf '  %s\n' "$*"; }

# ---------------------------------------------------------------------------
# The server — found by the port it listens on.
# ---------------------------------------------------------------------------
stop_server() {
  local pid
  pid=$(ss -tlnp 2>/dev/null | awk '/:8080 / { match($0, /pid=([0-9]+)/, a); if (a[1] != "") print a[1] }' | head -1)

  if [[ -z "$pid" ]]; then
    note "server: not running"
    return 0
  fi

  note "server: stopping (pid $pid)"
  kill "$pid" 2>/dev/null || true
  for _ in $(seq 1 5); do
    kill -0 "$pid" 2>/dev/null || break
    sleep 1
  done
  if kill -0 "$pid" 2>/dev/null; then
    # `go run .` forks the real binary — kill the group so both go.
    local pgid
    pgid=$(ps -o pgid= -p "$pid" 2>/dev/null | tr -d ' ')
    [[ -n "$pgid" && "$pgid" != "$pid" ]] && kill -- "-$pgid" 2>/dev/null || true
    for _ in $(seq 1 3); do
      kill -0 "$pid" 2>/dev/null || break
      sleep 1
    done
  fi
  kill -9 "$pid" 2>/dev/null || true
  stopped=1
}

# ---------------------------------------------------------------------------
# Metro — found by the port it listens on.
# ---------------------------------------------------------------------------
stop_metro() {
  local pid
  pid=$(ss -tlnp 2>/dev/null | awk '/:8081 / { match($0, /pid=([0-9]+)/, a); if (a[1] != "") print a[1] }' | head -1)

  if [[ -z "$pid" ]]; then
    note "metro: not running"
    return 0
  fi

  note "metro: stopping (pid $pid)"
  # npm exec is the parent; killing it can orphan the node process, so take
  # the whole process group.
  local pgid
  pgid=$(ps -o pgid= -p "$pid" 2>/dev/null | tr -d ' ')
  if [[ -n "$pgid" ]]; then
    kill -TERM -- "-$pgid" 2>/dev/null || kill -TERM "$pid" 2>/dev/null || true
  else
    kill -TERM "$pid" 2>/dev/null || true
  fi
  for _ in $(seq 1 5); do
    kill -0 "$pid" 2>/dev/null || break
    sleep 1
  done
  kill -9 "$pid" 2>/dev/null || true
  stopped=1
}

# ---------------------------------------------------------------------------
# run.sh — the script that owns the emulator + Metro in the app pane.
# ---------------------------------------------------------------------------
stop_run_script() {
  local pids
  pids=$(pgrep -f 'bash \./run\.sh' 2>/dev/null || true)
  if [[ -z "$pids" ]]; then
    note "run.sh: not running"
    return 0
  fi
  for pid in $pids; do
    note "run.sh: stopping (pid $pid)"
    kill -TERM "$pid" 2>/dev/null || true
  done
  sleep 1
  for pid in $pids; do
    kill -9 "$pid" 2>/dev/null || true
  done
  stopped=1
}

# ---------------------------------------------------------------------------
# The emulator — asked to shut down through adb, then forced if needed.
# ---------------------------------------------------------------------------
stop_emulator() {
  local serial
  serial=$("$ADB" devices 2>/dev/null | awk '/^emulator-[0-9]+/ { print $1; exit }')

  if [[ -z "$serial" ]]; then
    note "emulator: not running"
    return 0
  fi

  note "emulator: stopping ($serial)"
  "$ADB" -s "$serial" emu kill >/dev/null 2>&1 || true

  for _ in $(seq 1 10); do
    sleep 1
    [[ -n "$("$ADB" devices 2>/dev/null | awk '/^emulator-[0-9]+/ { print $1; exit }')" ]] || break
  done

  # Still there — kill qemu directly.
  local qemu
  qemu=$(pgrep -f 'qemu-system-x86_64' 2>/dev/null || true)
  for pid in $qemu; do
    kill -TERM "$pid" 2>/dev/null || true
  done
  sleep 2
  for pid in $qemu; do
    kill -9 "$pid" 2>/dev/null || true
  done
  stopped=1
}

# ---------------------------------------------------------------------------
# Leftovers — the detached watcher run.sh leaves behind, and the emulator
# launcher. These are harmless but pile up, so clear them.
# ---------------------------------------------------------------------------
stop_leftovers() {
  local pids
  pids=$(pgrep -f 'umbriel msg window-set-primary-extent' 2>/dev/null || true)
  for pid in $pids; do
    note "watcher: stopping (pid $pid)"
    kill -9 "$pid" 2>/dev/null || true
  done
  [[ -n "$pids" ]] && stopped=1

  pids=$(pgrep -f 'emulator.*-no-snapshot-load' 2>/dev/null || true)
  for pid in $pids; do
    note "emulator launcher: stopping (pid $pid)"
    kill -9 "$pid" 2>/dev/null || true
  done
  [[ -n "$pids" ]] && stopped=1
}

echo "stopping carpe dev environment..."
stop_server
stop_metro
stop_run_script
stop_emulator
stop_leftovers

# Give the emulator a moment to actually release the port.
sleep 1

if ss -tlnp 2>/dev/null | grep -qE ':(8080|8081) '; then
  echo "warning: something is still listening on 8080/8081"
  ss -tlnp 2>/dev/null | grep -E ':(8080|8081) '
  exit 1
fi

echo "done"
