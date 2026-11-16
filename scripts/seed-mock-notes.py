"""
Seeds the carpe server with five previous days of mock journal notes.

Run from the project root:

    python3 scripts/seed-mock-notes.py

The notes are written in the style of interstitial journaling: short, in-the-moment
entries that say what was happening and what comes next. Each one is stamped at
a plausible hour on its day, so the Read view has a believable history to scroll
through.

One note on the last day is deleted, so the deletion path is exercised by real
data rather than only by the tests.

The notes are posted through the HTTP API rather than written straight into
notes.db, so the server does exactly what it does for the app: it stores them,
ignores duplicates by id, and broadcasts the change.
"""

import datetime
import json
import urllib.error
import urllib.request
import uuid

API = "http://127.0.0.1:8080"

# (hour, minute, body) for each day, newest day first.
DAYS = [
    (
        datetime.date(2026, 11, 15),
        [
            (9, 12, "opened the laptop, still half asleep"),
            (9, 48, "coffee. reading the notes from yesterday, felt good to see them"),
            (11, 5, "finally started the thing I kept postponing"),
            (13, 30, "took a break, walked around the block"),
            (15, 22, "back at it, this part is actually not bad"),
            (18, 40, "stopped for the day. tired but it was a real day"),
        ],
    ),
    (
        datetime.date(2026, 11, 14),
        [
            (8, 40, "woke up late, no alarm today"),
            (10, 15, "made breakfast properly for once"),
            (12, 0, "cleaned the kitchen, it helps to start clean"),
            (14, 22, "tried the new thing, liked it more than expected"),
            (17, 50, "groceries and a long walk"),
            (20, 10, "read a bit, then bed"),
        ],
    ),
    (
        datetime.date(2026, 11, 13),
        [
            (7, 55, "up before the alarm for once"),
            (8, 30, "wrote out what I want to get done today, just three things"),
            (10, 45, "first thing done, that feels good"),
            (13, 15, "second thing, the hard one, went better than feared"),
            (16, 30, "third thing done. the list is empty and the day is not over"),
            (21, 25, "tired but satisfied. not a bad friday"),
        ],
    ),
    (
        datetime.date(2026, 11, 12),
        [
            (9, 5, "late start, losing the morning again"),
            (11, 40, "finally focused, small window though"),
            (14, 0, "lunch, too much coffee"),
            (15, 50, "scattered, couldn't hold onto the thread"),
            (17, 30, "gave up on it for today, that is allowed"),
            (22, 10, "cant sleep yet, brain still going"),
        ],
    ),
    (
        datetime.date(2026, 11, 11),
        [
            (8, 20, "showered, got out of bed"),
            (9, 30, "started the day by writing instead of scrolling, good choice"),
            (12, 25, "lunch with a friend, talked about the project"),
            (14, 45, "back to it, lighter today"),
            (16, 20, "small win, the thing works now"),
            (19, 0, "cooked dinner properly, watched something"),
            (23, 15, "writing this before bed, want to remember today was fine"),
        ],
    ),
]

# A note that gets deleted afterwards, so the deletion has a real id to travel
# with. It is on the oldest day, so it is off the top of the day wheel.
DELETED_NOTE = (
    datetime.date(2026, 11, 11),
    7, 5,
    "this one gets deleted, to prove the deletion travels",
)


def request(path: str, method: str = "GET", body: dict | None = None):
    data = json.dumps(body).encode() if body is not None else None
    headers = {"Content-Type": "application/json"} if data else {}
    req = urllib.request.Request(
        f"{API}{path}", data=data, headers=headers, method=method
    )
    with urllib.request.urlopen(req, timeout=5) as response:
        return response.status, response.read()


def main() -> None:
    total = 0
    for day, entries in DAYS:
        for hour, minute, body in entries:
            ts = int(
                datetime.datetime(day.year, day.month, day.day, hour, minute).timestamp() * 1000
            )
            note = {"id": str(uuid.uuid4()), "ts": ts, "body": body}
            request("/notes", "POST", note)
            total += 1
        print(f"  {day.strftime('%a %d %b')}: {len(entries)} notes")

    # One note, posted and then deleted, so the server has a tombstone to
    # report and the client has something to learn.
    day, hour, minute, body = DELETED_NOTE
    ts = int(datetime.datetime(day.year, day.month, day.day, hour, minute).timestamp() * 1000)
    deleted_id = str(uuid.uuid4())
    request("/notes", "POST", {"id": deleted_id, "ts": ts, "body": body})
    request(f"/notes/{deleted_id}", "DELETE")
    print(f"  {day.strftime('%a %d %b')}: 1 note, deleted")

    print(f"\nseeded {total + 1} notes across {len(DAYS)} days (1 deleted)")


if __name__ == "__main__":
    main()
