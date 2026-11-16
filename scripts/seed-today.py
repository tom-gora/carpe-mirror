"""
Replaces today's notes with a busy set of mock notes.

Run from the project root:

    python3 scripts/seed-today.py

Everything written today is deleted first, then twenty new notes are posted
through the HTTP API — the same path the app uses, so the server stores them
and broadcasts the change like any other write.
"""

import datetime
import json
import urllib.error
import urllib.request
import uuid

API = "http://127.0.0.1:8080"

# (hour, minute, body) — a busy day, in the style of interstitial journaling.
TODAY = [
    (7, 12, "up before the alarm, actually woke up this time"),
    (7, 40, "coffee and a banana, staring at the ceiling a bit first"),
    (8, 5, "opened the laptop, emails first as usual"),
    (8, 50, "answered the thing I've been putting off since friday"),
    (9, 35, "stand up, walk around, look at something that isn't a screen"),
    (10, 15, "the meeting. talked for an hour, decided very little"),
    (11, 20, "back to it. actually got something done this time"),
    (12, 5, "lunch at the desk again, should not have"),
    (13, 10, "that bit finally works. it was one line the whole time"),
    (14, 0, "wrote the thing down so I stop thinking about it"),
    (14, 40, "took a break, made tea, watched the rain for a bit"),
    (15, 30, "the hard part. did not enjoy it, did it anyway"),
    (16, 45, "stepped away from the screen, went outside for five minutes"),
    (17, 20, "reviewing today's work. more of it than usual, which is something"),
    (18, 10, "dinner. proper dinner, not at the desk for once"),
    (19, 0, "cleaned the kitchen, wiped the desk"),
    (20, 15, "read for a while. nothing on a screen"),
    (21, 30, "packed the bag for tomorrow, laid out the clothes"),
    (22, 20, "the thing keeps nagging at me, wrote it down so it can wait"),
    (23, 40, "bed. wrote this one before turning the light off"),
]


def post_note(note: dict) -> bool:
    data = json.dumps(note).encode()
    request = urllib.request.Request(
        f"{API}/notes",
        data=data,
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(request, timeout=5) as response:
            return response.status == 200
    except urllib.error.URLError as error:
        print(f"  failed: {error}")
        return False


def get_notes(from_ms: int, to_ms: int) -> list:
    url = f"{API}/notes?from={from_ms}&to={to_ms}"
    with urllib.request.urlopen(url, timeout=10) as response:
        return json.loads(response.read().decode())


def delete_note(note_id: str) -> bool:
    request = urllib.request.Request(f"{API}/notes/{note_id}", method="DELETE")
    try:
        with urllib.request.urlopen(request, timeout=5) as response:
            return response.status == 204
    except urllib.error.HTTPError as error:
        if error.code == 404:
            return True  # already gone
        print(f"  delete failed: {error}")
        return False


def main() -> None:
    now = datetime.datetime.now()
    start = int(datetime.datetime(now.year, now.month, now.day).timestamp() * 1000)
    end = int(
        datetime.datetime(now.year, now.month, now.day + 1).timestamp() * 1000
    )

    existing = get_notes(start, end)
    print(f"deleting {len(existing)} of today's notes")
    for note in existing:
        delete_note(note["id"])

    added = 0
    skipped = 0
    for hour, minute, body in TODAY:
        # Only write notes that have already happened — a note stamped in the
        # future would sit below the ones that follow it.
        stamp = datetime.datetime(now.year, now.month, now.day, hour, minute)
        if stamp > now:
            skipped += 1
            continue
        ts = int(stamp.timestamp() * 1000)
        if post_note({"id": str(uuid.uuid4()), "ts": ts, "body": body}):
            added += 1

    print(
        f"posted {added} notes for today ({now.strftime('%A %d %B')})"
        + (f", skipped {skipped} that would be in the future" if skipped else "")
    )


if __name__ == "__main__":
    main()
