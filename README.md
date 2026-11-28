<br>
<center>
<img src="./assets/repo/logo.svg" alt="Carpe logo" width="240">
</center>
<br>

# Carpe

A small personal interstitial journal for Android.

The idea is simple: capture a thought the moment it happens, log it in between doing other things, review it any time later.

More about what is an interstitial journal [HERE](https://theusefuljournal.com/productivity/interstitial-journaling/) and [HERE](https://actionablenotes.substack.com/p/how-to-interstitial-journal-in-one).

In Carpe there is no accounts, no cloud service, no social anything. Just a text input, a history browser, and a Go server hosted anywhere a client phone phone can talk to. Can be hosted at home, client app is local first and if away, it will sync all added notes after comming back and reconnecting to the same network as server. Can be thrown on a VPS and it will sync over the internet. Multiple phones? Also syncing. Sync was built for additional clients, because in the future when I receive a preordered rePebble watch I plan to have additional client for it.

Built both as a Uni project and a personally motivated small useful tool.

NOTE: Strictly Android only as per school's and my requirements.

______________________________________________________________________

# Screenshots

| ![Write](./assets/repo/screenshot-write-light.png) | ![Write with shake-to-clear](./assets/repo/screenshot-write-dark-shake.png) | ![Read](./assets/repo/screenshot-read-light.png) |
|:---:|:---:|:---:|
| ![Settings (dark)](./assets/repo/screenshot-settings-dark.png) | ![Settings (light)](./assets/repo/screenshot-settings-light.png) | ![Server URL](./assets/repo/screenshot-settings-server.png) |

- **Write** - today's log only

______________________________________________________________________

## Features

- **Dictate a note** - Not decoding audio bits myself or calling kotlin APIs. Just wrapping a ready made 3rd party library [LINK](https://github.com/ChathuraLiyanapathirana/react-native-voice-to-text)

- **Shake phone to clear input** - Slightly less 3rd party `Accelerometer` package from `expo-go`. My owm aggressive test curve and 3 shakes count making it a veeeery deliberate gesture.

- **Cleanup** - scheduled daily sweep that deletes notes older than a configured interval. Configured once, synced to all devices through the server in such hacky way so deletion occurs to from user's point of view always at their local midnight regardless where the client is. (I sometimes travel between Greenwich and Central EU zones - a personally motivated feature).

- **Sync** - local SQLite storage first! The Go server keeps a mirror and manages sync pushing event notifications via persistent web socket connection. So clients sync as soon as they can automatically. Data travels through good old REST over http.

- **Theme** - Material You on Android. Using system colors by default with a hardcoded fallback (should never be reached but it is there)

## How it works

The app writes to a local SQLite database first, then syncs with the server in the background. The UI never waits on the network. The server keeps its own SQLite and pushes a `data_changed` or `settings_changed` WebSocket event when something changes so other connected clients can pull.

Cleanup runs once per local calendar day on each machine independently using its own local midnight. The interval setting is shared - written to the server and pushed to all clients immediately so every device cleans the same range.
The genius is, the notes are an immutable dump, which you are never meant to granullary delete. For that reason, a sweep can just handle the entire day of notes as day is really the unit here. Each client at it's own midnight marks the old notes for the chopping block, which is a dedicated soft-deletion field. From that point these notes are not shown on the client and are excluded from any sync operations, so they will not be restored from server that might be out west andf still haven't reached its midnight (yes, server also deletes at it's midnight) not re-pushed up if client happens to be ahead of server. Each machine keeps the notes shadow-hidden for 24 hours then deletes on the next cycle. This simple trick makes it so cleaned notes always disappear to thje user at midnight and the state of the database never drifts even during travels. The only thing immediately synchronized between all clients and always checked before any destructive operation is what is the setting for cleanup (how old notes to wipe) set again in days. So the clients always wipe the same latest configured range. I am sure this misses some edge cases but for this project this simple sync engine is fine.

______________________________________________________________________

## The server

```bash
cd server
go run . --port 8080 --db-file-name notes.db
```

| Flag | Default |
|---|---|
| `--port` | `8080` |
| `--db-file-name` | `notes.db` |
| `--debug` | off |

`--debug` enables verbose request logging and makes cleanup always treat itself as due (executing without waiting for midnight), useful when testing the cleanup flow.

______________________________________________________________________

## The client app

Needs a development build (not Expo Go) because using packages wrapping native kotlin code.

- JDK 17 required
- Gradle 9 with the Expo-pinned

```bash
# correct java in path
export JAVA_HOME=<path-to-java-17-openjdk>
export PATH="$JAVA_HOME/bin:$PATH"
# can be set in .env
export EXPO_PUBLIC_API_URL=http://10.0.2.2:8080
export EXPO_PUBLIC_DEBUG=0

npx expo prebuild --platform android --no-install

npx expo run:android --variant debug --port 8081
```

NOTE: url can be always changed in the UI settings and is stored locally on the db to persist.

______________________________________________________________________

## Building an APK

Same java requirements.

```bash
# correct java in path
export JAVA_HOME=<path-to-java-17-openjdk>
export PATH="$JAVA_HOME/bin:$PATH"
# can be set in .env
export EXPO_PUBLIC_API_URL="${EXPO_PUBLIC_API_URL:-http://10.0.2.2:8080}"

# prebuild if android dir not present with all the build cache
if [ ! -d android ]; then
    npx expo prebuild --platform android --no-install
fi

# arm64-v8a for arm/ x86_64 for emulator
cd android && ./gradlew assembleRelease -PreactNativeArchitectures=arm64-v8a

# if success copy apk up into the dir tree
mkdir -p build && \
cp android/app/build/outputs/apk/release/app-release.apk build/carpe-release.apk
```

______________________________________________________________________

## Notes

Android only. No iOS, no web build. Intentional tight scope due to minimal school requirements (personally, if I build a web client, it will not be using react)

One user, no auth, personal project. The WebSocket endpoint accepts any origin. Do not expose to the internet or at least put behind a proxy. TODO: could be secured even with a public-private key or some other verification.

The per-note soft-delete mechanism exists as I was expecting full crud will be required by school, but eventually not implemented on the front as it was going against the app philosophy. Only scheduled cleanup.

______________________________________________________________________

## LICENSE

Released under:
[MIT License](./LICENSE)

