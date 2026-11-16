#!/usr/bin/env bash
#
# run.sh — boot an Android AVD and run this Expo project on it as a dev server.
#
# Portable: drop it into any Expo project and run it. It works out the
# project directory from its own location, installs dependencies if they are
# missing, and makes sure the emulator has an Expo Go build matching the
# project's Expo SDK (each Expo Go release supports exactly one SDK).
#
# What this does, in order:
#   1. Captures the calling terminal's window id and shrinks it to 76% so the
#      emulator window has room.
#   2. Installs dependencies if node_modules is missing.
#   3. Starts the Android emulator (unless one is already running).
#   4. Waits until adb reports the device as online *and* Android has
#      finished booting.
#   5. Re-establishes `adb reverse tcp:8081 tcp:8081` for Metro.
#   6. Starts the Metro bundler bound to localhost.
#   7. Launches Expo Go at exp://127.0.0.1:8081.
#   8. Refocuses the terminal, and restores it to full width when the
#      emulator exits.
#
# The carpe Go server is NOT tunneled. The emulator reaches the host directly
# at http://10.0.2.2:8080 (the QEMU host gateway). Run it separately with
# `cd server && go run .` when you want the app to talk to it; the app works
# entirely offline against its local SQLite mirror when it is not running.
#
# Compositor handling mirrors the `emedium-phone` fish function: it uses
# `umbriel` to resize and refocus the terminal. Pass --no-wm to skip that.
#
# Why step 3 is not optional:
#   The emulator's bundle URL is `exp://127.0.0.1:8081`, which only works
#   from inside the guest. `adb reverse` tunnels the guest's localhost:8081
#   back to the host's. The tunnel lives in the emulator's runtime state and
#   is wiped every time the emulator restarts, which is why it is re-created
#   on every run.
#
#   Metro itself binds to all interfaces (--host lan), so a physical phone
#   on the same network can reach it directly at the host's LAN address —
#   that is what the QR code in the terminal encodes. The emulator does not
#   need the LAN address; it goes through the reverse tunnel either way.
#
#   The carpe Go server binds to all interfaces too, so the app reaches it
#   at http://10.0.2.2:8080 from the emulator, or at the host's LAN address
#   from a physical phone. See EXPO_PUBLIC_API_URL in .env.
#
# Usage:
#   ./run.sh                # full flow: boot emulator + metro + Expo Go
#   ./run.sh --no-emulator  # emulator is already running; skip booting it
#   ./run.sh --port 8082    # use a different Metro port
#   ./run.sh --help         # show usage
#
set -euo pipefail

# ---------------------------------------------------------------------------
# Config
# ---------------------------------------------------------------------------
SDK_ROOT="${ANDROID_SDK_ROOT:-$HOME/.local/share/android-sdk}"
ADB="$SDK_ROOT/platform-tools/adb"
EMULATOR="$SDK_ROOT/emulator/emulator"
AVD_NAME="${AVD_NAME:-medium_phone}"
EXPO_GO_PKG="host.exp.exponent"
PROJECT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PORT=8081
START_EMULATOR=1
METRO_PID=""
EMU_PID=""
TERM_WIN=""
COMPOSITOR=1
SHRUNK=0

# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------
RED=$'\033[31m'; GREEN=$'\033[32m'; YELLOW=$'\033[33m'; BLUE=$'\033[34m'; NC=$'\033[0m'

info()  { printf '%s[·]%s %s\n' "$BLUE" "$NC" "$*"; }
ok()    { printf '%s[+]%s %s\n' "$GREEN" "$NC" "$*"; }
warn()  { printf '%s[!]%s %s\n' "$YELLOW" "$NC" "$*"; }
die()   { printf '%s[x]%s %s\n' "$RED" "$NC" "$*" >&2; exit 1; }

# --- Compositor helpers (umbriel) ------------------------------------------
#
# Same logic as the `emedium-phone` fish function:
#   * capture the calling terminal's window id *before* focus moves
#   * shrink the terminal so the emulator window has room
#   * restore focus with `window-focus <id>` (precise; the old
#     "focus-previous" double-jump landed on the emulator's own control
#     buttons window instead of the terminal)
#   * re-expand the terminal and refocus it once the emulator exits
#
# NOTE: `umbriel windows --json` reports several windows with "focused": true
# (stale flags on hidden scratchpads and on other workspaces), and
# "visible" is not a reliable proxy either — a window on another workspace
# can report visible=true while the real terminal reports visible=false.
# The "active" flag is the one that identifies exactly one window: the one
# that actually has keyboard focus.

# Id of the window that currently has keyboard focus.
focused_window_id() {
  umbriel windows --json 2>/dev/null \
    | jq -r '[.[] | select(.active == true)][0].id // empty' 2>/dev/null
}

wm_focus() {
  [[ -n "$1" ]] || return 0
  umbriel msg window-focus "$1" >/dev/null 2>&1 || true
}

wm_set_extent() {
  umbriel msg window-set-primary-extent "$1" >/dev/null 2>&1 || true
}

# Put the terminal back the way we found it.
restore_terminal() {
  [[ $COMPOSITOR -eq 1 ]] || return 0
  [[ $SHRUNK -eq 1 ]] || return 0
  wm_set_extent 1.0
  wm_focus "$TERM_WIN"
}

have_compositor() {
  command -v umbriel >/dev/null 2>&1 && command -v jq >/dev/null 2>&1
}

# Focus the terminal, and keep trying for a while.
#
# The emulator window takes focus whenever it appears, so a single
# "sleep then focus" is a race: it works if nothing else grabs focus in the
# meantime, and silently fails if something does. Re-focusing an
# already-focused window is harmless, so we just keep re-asserting until the
# terminal actually holds focus (or we run out of patience).
refocus_terminal() {
  [[ $COMPOSITOR -eq 1 ]] || return 0
  [[ -n "$TERM_WIN" ]] || return 0

  local deadline=$(( SECONDS + ${1:-20} ))
  while (( SECONDS < deadline )); do
    sleep 1
    if [[ "$(focused_window_id)" == "$TERM_WIN" ]]; then
      return 0
    fi
    wm_focus "$TERM_WIN"
  done
  # One last sweep in case something stole it during the loop.
  wm_focus "$TERM_WIN"
}

# Hold focus on the terminal for a while, regardless of what else grabs it.
#
# Unlike refocus_terminal this does NOT return early when the terminal
# already has focus — it keeps re-asserting focus for the whole duration.
# That matters at emulator-launch time: the emulator window appears some
# seconds later, so a "focus once and return" would do nothing.
hold_terminal_focus() {
  [[ $COMPOSITOR -eq 1 ]] || return 0
  [[ -n "$TERM_WIN" ]] || return 0

  local deadline=$(( SECONDS + ${1:-30} ))
  while (( SECONDS < deadline )); do
    sleep 1
    if [[ "$(focused_window_id)" != "$TERM_WIN" ]]; then
      wm_focus "$TERM_WIN"
    fi
  done
}

# --- Project helpers ---------------------------------------------------------

# The Expo SDK version this project targets, e.g. "58".
# Taken from the `expo` dependency in package.json, which is what sets the
# project's SDK. Empty if the project has no Expo dependency.
project_sdk_version() {
  node -e '
    try {
      const pkg = require(process.argv[1] + "/package.json");
      const all = { ...(pkg.dependencies||{}), ...(pkg.devDependencies||{}) };
      const expo = all.expo;
      if (!expo) process.exit(0);
      const m = String(expo).match(/(\d+)/);
      if (m) process.stdout.write(m[1]);
    } catch (e) { /* no package.json yet */ }
  ' "$PROJECT_DIR" 2>/dev/null
}

# The SDK version the Expo Go installed on the device supports, e.g. "58".
# Reads the versionName of the installed package: Expo Go's version numbers
# embed the SDK ("58.0.5" -> 58, but "2.33.22" -> 53, so the version string
# is not enough on its own — we fall back to the SDK->version table).
installed_expo_go_sdk() {
  local ver
  ver="$("$ADB" shell dumpsys package "$EXPO_GO_PKG" 2>/dev/null \
        | awk '/versionName=/ { gsub(/[^0-9.]/, "", $1); print $1; exit }' \
        | tr -d '\r')"
  [[ -z "$ver" ]] && return 1

  # Old Expo Go versioning (2.x) does not encode the SDK.
  if [[ "$ver" == 2.* ]]; then
    return 1
  fi

  echo "$ver" | cut -d. -f1
}

# Map an SDK number to the matching Expo Go APK filename.
# `expo-go versions android` prints tab-separated rows:
#   SDK 58<TAB>Expo Go 58.0.5<TAB>https://.../Expo-Go-58.0.5.apk
expo_go_apk_for_sdk() {
  local sdk="$1"
  npx --yes expo-go versions android 2>/dev/null \
    | awk -F'\t' -v sdk="SDK $sdk" '$1 == sdk { n = split($3, p, "/"); print p[n]; exit }'
}

# Install dependencies if they are missing.
ensure_dependencies() {
  if [[ -d "$PROJECT_DIR/node_modules" ]]; then
    ok "dependencies already installed"
    return 0
  fi

  info "node_modules missing — installing dependencies (npm install)"
  if ! ( cd "$PROJECT_DIR" && npm install ); then
    die "npm install failed"
  fi
  ok "dependencies installed"
}

usage() {
  cat <<EOF
${BLUE}run.sh${NC} — boot the $AVD_NAME AVD and run this Expo project on it.

USAGE
  ./run.sh [options]

  Drop this script into any Expo project and run it. It installs
  dependencies if needed, makes sure the emulator has an Expo Go build
  matching this project's SDK, then starts Metro and launches the app.

OPTIONS
  --no-emulator     Do not start the emulator; use one that is already running.
  --no-wm           Do not resize/re-focus the terminal (no compositor calls).
  --port <n>        Metro port to use (default: $PORT).
  -h, --help        Show this help and exit.

ENVIRONMENT
  ANDROID_SDK_ROOT  Android SDK location (default: ~/.local/share/android-sdk)
  AVD_NAME          AVD to boot (default: $AVD_NAME)

NOTES
  * The emulator reaches the dev server through an 'adb reverse' tunnel that
    is re-created on every run, because its bundle URL points at its own
    localhost.
  * Do NOT pass -gpu swiftshader_indirect to the emulator: software rendering
    makes Android's SystemUI ANR ("System UI isn't responding").
  * The terminal is shrunk to 76% while the emulator runs, and restored to
    full width (and refocused) when the emulator exits.
  * Bare React Native projects (no 'expo' dependency) are not supported —
    they need a native build, not Expo Go.
EOF
}

cleanup() {
  if [[ -n "$METRO_PID" ]] && kill -0 "$METRO_PID" 2>/dev/null; then
    info "stopping Metro (pid $METRO_PID)"
    kill "$METRO_PID" 2>/dev/null || true
    wait "$METRO_PID" 2>/dev/null || true
  fi

  # Restore the terminal only if the emulator is actually gone. If it is
  # still running, the detached watcher will restore it when the emulator
  # exits — restoring here too would undo the point of shrinking it.
  if [[ -n "$EMU_PID" ]] && kill -0 "$EMU_PID" 2>/dev/null; then
    if [[ -z "${LAUNCHER_PID:-}" ]] || ! kill -0 "$LAUNCHER_PID" 2>/dev/null; then
      info "emulator still running — leaving the terminal as it is"
      return 0
    fi
  fi
  restore_terminal
}
trap cleanup EXIT INT TERM

# ---------------------------------------------------------------------------
# Args
# ---------------------------------------------------------------------------
while [[ $# -gt 0 ]]; do
  case "$1" in
    --no-emulator) START_EMULATOR=0; shift ;;
    --no-wm)       COMPOSITOR=0; shift ;;
    --port)
      [[ $# -ge 2 ]] || die "--port needs a number"
      PORT="$2"
      shift 2
      ;;
    -h|--help) usage; exit 0 ;;
    *)          die "unknown option: $1 (try --help)" ;;
  esac
done

# ---------------------------------------------------------------------------
# Preflight
# ---------------------------------------------------------------------------
info "preflight checks"

[[ -x "$ADB" ]]      || die "adb not found at $ADB"
[[ -x "$EMULATOR" ]] || die "emulator not found at $EMULATOR"
command -v node >/dev/null || die "node not found in PATH"
command -v npm  >/dev/null || die "npm not found in PATH"
[[ -f "$PROJECT_DIR/package.json" ]] \
  || die "no package.json in $PROJECT_DIR — run this from a project root"

# A bare React Native project (react-native init) has no Expo dependency and
# no Expo Go path. It needs a native build, which needs Android build-tools
# and an NDK. Fail clearly rather than letting it break confusingly later.
PROJECT_SDK="$(project_sdk_version)"
if [[ -z "$PROJECT_SDK" ]]; then
  die "this project has no 'expo' dependency.
    This script drives the app through Expo Go, which only works with Expo
    projects. For a bare React Native project you need a native build:
      npx expo prebuild && npx expo run:android
    (that needs Android build-tools and an NDK installed under \$ANDROID_SDK_ROOT)"
fi
ok "Expo project detected (SDK $PROJECT_SDK)"

ensure_dependencies

# ---------------------------------------------------------------------------
# Compositor: capture the terminal and give the emulator room
# ---------------------------------------------------------------------------
# This has to happen *before* the emulator window opens, while the terminal
# is still the focused window — otherwise we capture the emulator's id
# instead of ours.
if [[ $COMPOSITOR -eq 1 ]]; then
  if have_compositor; then
    TERM_WIN="$(focused_window_id)"
    if [[ -n "$TERM_WIN" && "$TERM_WIN" != "null" ]]; then
      wm_set_extent 0.76
      SHRUNK=1
      ok "terminal shrunk to 76% (window id $TERM_WIN)"
    else
      warn "could not determine the focused window id — skipping resize"
      COMPOSITOR=0
    fi
  else
    warn "umbriel/jq not found — skipping window management"
    COMPOSITOR=0
  fi
else
  info "window management disabled (--no-wm)"
fi

# ---------------------------------------------------------------------------
# Emulator
# ---------------------------------------------------------------------------
# Resolve the serial of an emulator that is already running, if any.
find_emulator_serial() {
  "$ADB" devices 2>/dev/null \
    | awk '/^emulator-[0-9]+/ { print $1; exit }'
}

# The pid of the actual emulator process.
#
# The `emulator` binary is only a launcher: it forks the real
# qemu-system-x86_64 and then exits. So $! from launching it points at the
# launcher, which is gone a moment later — watching that pid would make the
# "restore the terminal when the emulator exits" watcher fire immediately.
# The qemu process is the one that lives for the emulator's lifetime.
find_qemu_pid() {
  pgrep -f 'qemu-system-x86_64' 2>/dev/null | head -1 || true
}

SERIAL="$(find_emulator_serial)"

if [[ -n "$SERIAL" ]]; then
  ok "emulator already running (serial: $SERIAL)"
  # We did not start it, so we cannot watch the launcher pid. Find the qemu
  # process instead, so the terminal still gets restored when it exits.
  EMU_PID="$(find_qemu_pid)"
  [[ -z "$EMU_PID" ]] && warn "could not find the emulator's qemu pid"
  # No launcher pid in this case — we did not spawn it.
  LAUNCHER_PID=""
else
  [[ $START_EMULATOR -eq 1 ]] \
    || die "no emulator running and --no-emulator was given"

  info "starting emulator '$AVD_NAME' (cold boot, no snapshot)"
  # -no-snapshot-load forces a real cold boot. Loading a stale Quickboot
  # snapshot makes QEMU fail with "error while loading state for instance
  # 0x0 of device 'goldfish_pipe'" and the boot then hangs forever on
  # "adb: device offline".
  QT_QPA_PLATFORM=xcb "$EMULATOR" "@$AVD_NAME" -no-snapshot-load \
    >/dev/null 2>&1 &
  LAUNCHER_PID=$!

  # Wait for the qemu process to appear and take over from the launcher.
  # Watching the launcher pid would be useless — it exits as soon as qemu is
  # up, which would make the "restore on exit" watcher fire right away.
  EMU_PID=""
  QEMU_DEADLINE=$(( SECONDS + 60 ))
  while (( SECONDS < QEMU_DEADLINE )); do
    EMU_PID="$(find_qemu_pid)"
    [[ -n "$EMU_PID" ]] && break
    sleep 1
  done
  [[ -n "$EMU_PID" ]] || warn "could not find the emulator's qemu pid (launcher $LAUNCHER_PID)"

  ok "emulator launching (pid $EMU_PID) — this takes 60-120s on a cold boot"

  # The emulator window grabs focus as soon as it appears, which happens some
  # seconds into the boot. Keep the terminal focused for a while so that
  # whenever the emulator window opens, focus goes straight back to the
  # terminal. Only the terminal is involved — nothing else is moved.
  if [[ $COMPOSITOR -eq 1 ]]; then
    info "holding focus on the terminal while the emulator boots"
    hold_terminal_focus 45
  fi

  # The emulator process is left running in the background; we only wait for
  # adb to pick it up.
fi

# ---------------------------------------------------------------------------
# Wait for readiness
# ---------------------------------------------------------------------------
info "waiting for device to come online"

DEADLINE=$(( SECONDS + 300 ))
SERIAL=""

while (( SECONDS < DEADLINE )); do
  SERIAL="$(find_emulator_serial)"
  if [[ -n "$SERIAL" ]]; then
    STATE="$("$ADB" -s "$SERIAL" get-state 2>/dev/null || true)"
    if [[ "$STATE" == "device" ]]; then
      ok "adb online (serial: $SERIAL)"
      break
    fi
  fi
  sleep 2
done

[[ -n "$SERIAL" ]] || die "timed out waiting for the emulator to appear in adb"

# `device` alone is not enough — adb can report the device while Android is
# still starting up. Wait for the boot to actually complete, otherwise the
# first adb shell calls fail with "device offline".
info "waiting for Android to finish booting"
DEADLINE=$(( SECONDS + 300 ))

while (( SECONDS < DEADLINE )); do
  BOOTED="$("$ADB" -s "$SERIAL" shell getprop sys.boot_completed 2>/dev/null | tr -d '\r\n' || true)"
  if [[ "$BOOTED" == "1" ]]; then
    ok "Android booted"
    break
  fi
  sleep 3
done

[[ "${BOOTED:-}" == "1" ]] || die "timed out waiting for sys.boot_completed=1"

# ---------------------------------------------------------------------------
# Background watcher: restore the terminal when the emulator exits
# ---------------------------------------------------------------------------
# Detached from this shell, so it keeps running even though run.sh may exit
# first. Polls the emulator's pids and restores the terminal once they are
# gone — i.e. when the emulator is actually closed, not when it finishes
# booting.
#
# Both the launcher and qemu are watched: whichever finishes first counts as
# the emulator being done.
if [[ $COMPOSITOR -eq 1 && -n "$EMU_PID" ]]; then
  # setsid detaches it from this script's session, so it survives run.sh
  # exiting (e.g. Ctrl+C in Metro) and can still restore the terminal when
  # the emulator finally quits.
  setsid bash -c "
    while kill -0 $EMU_PID 2>/dev/null || kill -0 ${LAUNCHER_PID:-0} 2>/dev/null; do
      sleep 2
    done
    umbriel msg window-set-primary-extent 1.0 >/dev/null 2>&1 || true
    umbriel msg window-focus '$TERM_WIN' >/dev/null 2>&1 || true
  " >/dev/null 2>&1 &
  disown || true
  ok "watching emulator (pid $EMU_PID) — terminal will be restored on exit"
fi

# ---------------------------------------------------------------------------
# adb reverse — the essential bit
# ---------------------------------------------------------------------------
info "setting up adb reverse tunnel (tcp:$PORT -> host tcp:$PORT)"
"$ADB" -s "$SERIAL" reverse "tcp:$PORT" "tcp:$PORT" >/dev/null \
  || die "failed to create adb reverse tunnel"

# Verify it actually took, rather than trusting the exit code.
if "$ADB" -s "$SERIAL" reverse --list 2>/dev/null | grep -q "tcp:$PORT"; then
  ok "tunnel established"
else
  die "adb reverse did not take effect"
fi

# ---------------------------------------------------------------------------
# Metro
# ---------------------------------------------------------------------------
if curl -s --max-time 2 -o /dev/null "http://127.0.0.1:$PORT/status" 2>/dev/null; then
  ok "Metro already running on port $PORT — reusing it"
else
  info "starting Metro bundler on port $PORT"
  # --host lan binds to all interfaces, so a physical phone on the same
  # network can reach Metro directly at this machine's LAN address — that is
  # what the QR code in the terminal encodes. The emulator is unaffected: it
  # goes through the adb reverse tunnel to its own localhost.
  ( cd "$PROJECT_DIR" && npx expo start --host lan --port "$PORT" ) &
  METRO_PID=$!

  info "waiting for Metro to come up"
  DEADLINE=$(( SECONDS + 120 ))
  while (( SECONDS < DEADLINE )); do
    if curl -s --max-time 2 -o /dev/null "http://127.0.0.1:$PORT/status" 2>/dev/null; then
      ok "Metro is up"
      break
    fi
    if ! kill -0 "$METRO_PID" 2>/dev/null; then
      die "Metro exited unexpectedly"
    fi
    sleep 2
  done

  curl -s --max-time 2 -o /dev/null "http://127.0.0.1:$PORT/status" 2>/dev/null \
    || die "Metro did not start in time"
fi

# ---------------------------------------------------------------------------
# Expo Go
# ---------------------------------------------------------------------------
# Each Expo Go build supports exactly ONE SDK. If the installed one does not
# match this project's SDK, Expo Go shows "Project is incompatible with this
# version of Expo Go" and refuses to load — with no error from the dev
# server. So the version has to be checked and corrected here.
install_expo_go_for_sdk() {
  local sdk="$1"
  local apk url

  info "downloading Expo Go for SDK $sdk (this is ~225 MB)"

  # Prefer the direct URL resolver; fall back to the versions table.
  url="$(npx --yes expo-go url android "$sdk" 2>/dev/null \
        | grep -oE 'https://[^[:space:]]+\.apk' | head -1)"
  if [[ -z "$url" ]]; then
    url="$(npx --yes expo-go versions android 2>/dev/null \
          | awk -F'\t' -v sdk="SDK $sdk" '$1 == sdk { print $3; exit }')"
  fi
  [[ -n "$url" ]] || die "could not resolve an Expo Go download URL for SDK $sdk"

  apk="$(basename "$url")"
  local tmpdir
  tmpdir="$(mktemp -d)"
  curl -sL --max-time 900 -o "$tmpdir/$apk" "$url" \
    || { rm -rf "$tmpdir"; die "failed to download $apk"; }

  info "installing $apk"
  "$ADB" -s "$SERIAL" install -r "$tmpdir/$apk" >/dev/null \
    || { rm -rf "$tmpdir"; die "failed to install $apk"; }
  rm -rf "$tmpdir"
  ok "Expo Go for SDK $sdk installed"
}

expo_go_installed() {
  "$ADB" -s "$SERIAL" shell pm list packages 2>/dev/null | grep -q "$EXPO_GO_PKG"
}

if ! expo_go_installed; then
  warn "Expo Go is not installed on the emulator"
  install_expo_go_for_sdk "$PROJECT_SDK"
else
  INSTALLED_SDK="$(installed_expo_go_sdk || true)"
  if [[ -z "$INSTALLED_SDK" ]]; then
    # Could not determine the installed Expo Go's SDK (e.g. an old 2.x build
    # whose version number does not encode the SDK). Assume it is fine and
    # let Expo Go complain if it is not.
    warn "could not determine the installed Expo Go's SDK version — leaving it alone"
  elif [[ "$INSTALLED_SDK" != "$PROJECT_SDK" ]]; then
    warn "Expo Go supports SDK $INSTALLED_SDK, but this project is SDK $PROJECT_SDK"
    warn "installing the matching Expo Go (otherwise Expo Go refuses to load the project)"
    install_expo_go_for_sdk "$PROJECT_SDK"
  else
    ok "Expo Go matches project SDK $PROJECT_SDK"
  fi
fi

info "launching Expo Go at exp://127.0.0.1:$PORT"
"$ADB" -s "$SERIAL" shell am start -a android.intent.action.VIEW \
  -d "exp://127.0.0.1:$PORT" "$EXPO_GO_PKG" >/dev/null \
  || die "failed to launch Expo Go"

ok "Expo Go launched"

# ---------------------------------------------------------------------------
# Hand focus back to the terminal
# ---------------------------------------------------------------------------
# The emulator window takes focus whenever it appears, and so do any other
# windows that happen to pop up. A single "sleep then focus" is a race: it
# works if nothing else grabs focus in the meantime, and silently fails if
# something does.
#
# So: keep re-asserting focus for a while, and stop as soon as the terminal
# actually holds it. Re-focusing an already-focused window is harmless.
if [[ $COMPOSITOR -eq 1 && -n "$TERM_WIN" ]]; then
  info "returning focus to the terminal"
  refocus_terminal 30
fi

echo
ok "done — the app should be running on the emulator."
info "Metro is running in the foreground. Press Ctrl+C to stop it."
info "Editing App.js will hot-reload the app on the emulator."

# Keep Metro in the foreground so Ctrl+C stops it cleanly.
if [[ -n "$METRO_PID" ]]; then
  wait "$METRO_PID"
else
  info "reusing an external Metro — Ctrl+C to stop"
  # The fallback loop has to be interruptible, otherwise this script hangs
  # forever and leaks Metro + the watcher subshell when the orchestrator
  # that started us is gone.
  trap 'cleanup; exit 0' INT TERM
  while true; do sleep 1; done
fi
