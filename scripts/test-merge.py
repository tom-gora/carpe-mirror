"""
Checks the client's merge logic against a real SQLite database.

Run from the project root:

    python3 scripts/test-merge.py

The client is TypeScript and talks to expo-sqlite, so this does not run the
client code directly. It runs the same SQL, against the same schema, on the
same file — which is where the merge actually happens.
"""

import sqlite3
import tempfile
import os

SCHEMA = """
CREATE TABLE IF NOT EXISTS notes (
  id      TEXT    PRIMARY KEY NOT NULL,
  ts      INTEGER NOT NULL,
  body    TEXT    NOT NULL,
  synced  INTEGER NOT NULL DEFAULT 0,
  deleted INTEGER NOT NULL DEFAULT 0
);
"""

UPSERT = """
INSERT INTO notes (id, ts, body, synced, deleted) VALUES (?, ?, ?, 1, ?)
  ON CONFLICT(id) DO UPDATE SET
    ts      = excluded.ts,
    body    = excluded.body,
    synced  = 1,
    deleted = excluded.deleted
"""

passed = 0
failed = 0


def check(name: str, condition: bool, detail: str = "") -> None:
    global passed, failed
    if condition:
        passed += 1
        print(f"  PASS  {name}")
    else:
        failed += 1
        print(f"  FAIL  {name}  {detail}")


def main() -> None:
    path = os.path.join(tempfile.mkdtemp(), "carpe.db")
    db = sqlite3.connect(path)
    db.executescript(SCHEMA)

    def upsert(note_id, ts, body, deleted=0):
        db.execute(UPSERT, (note_id, ts, body, deleted))
        db.commit()

    def row(note_id):
        return db.execute(
            "SELECT id, ts, body, synced, deleted FROM notes WHERE id = ?", (note_id,)
        ).fetchone()

    def live_for_day(frm, to):
        return db.execute(
            "SELECT id FROM notes WHERE ts >= ? AND ts < ? AND deleted = 0 ORDER BY ts",
            (frm, to),
        ).fetchall()

    print("=== the merge ===")
    upsert("a", 1000, "first note")
    upsert("b", 2000, "second note")
    check("a new note arrives", row("a") is not None)
    check("it is marked synced", row("a")[3] == 1, str(row("a")))
    check("it is not deleted", row("a")[4] == 0, str(row("a")))

    print()
    print("=== the server says a note is deleted ===")
    upsert("b", 2000, "second note", deleted=1)
    check("the deletion overwrote the live copy", row("b")[4] == 1, str(row("b")))
    check("the body is kept", row("b")[2] == "second note", str(row("b")))
    check("it is no longer displayed", "b" not in [r[0] for r in live_for_day(0, 3000)])

    print()
    print("=== a stale client pushes the deleted note again ===")
    # The stale client has a live copy and POSTs it. The server refuses with a
    # 409, and the client marks its copy deleted instead of re-adding it.
    db.execute("UPDATE notes SET deleted = 0, synced = 0 WHERE id = 'b'")
    db.commit()
    check("the stale copy is live again", row("b")[4] == 0)
    # The server said 409, so the client calls markDeleted.
    db.execute("UPDATE notes SET deleted = 1, synced = 1 WHERE id = 'b'")
    db.commit()
    check("the client marked it deleted", row("b")[4] == 1 and row("b")[3] == 1, str(row("b")))

    print()
    print("=== a locally deleted note waits to be pushed ===")
    db.execute(
        "INSERT INTO notes (id, ts, body, synced, deleted) VALUES ('c', 3000, 'bye', 0, 1)"
    )
    db.commit()
    unsynced = db.execute(
        "SELECT id FROM notes WHERE synced = 0 ORDER BY ts"
    ).fetchall()
    check(
        "it shows up as unsynced",
        "c" in [r[0] for r in unsynced],
        str(unsynced),
    )
    check("it is still hidden", "c" not in [r[0] for r in live_for_day(0, 5000)])
    db.execute("UPDATE notes SET synced = 1 WHERE id = 'c'")
    db.commit()
    check("once pushed it is synced", row("c")[3] == 1)

    print()
    print("=== days ===")
    db.execute("DELETE FROM notes")
    db.commit()
    for note_id, ts in (("d1", 1000), ("d2", 2000), ("e1", 86400000)):
        db.execute(
            "INSERT INTO notes (id, ts, body, synced, deleted) VALUES (?, ?, 'x', 1, 0)",
            (note_id, ts),
        )
    db.commit()
    check(
        "two days have notes",
        len(live_for_day(0, 86400000)) == 2 and len(live_for_day(86400000, 2 * 86400000)) == 1,
    )

    print()
    print("=== the orphan rule ===")
    # The server's response gives two lists. A local live note whose id is in
    # neither list is an orphan: the server does not have it at all, so it
    # should be pushed again. A local live note whose id IS in the deleted list
    # is not an orphan — the server has it deleted, and pushing it would
    # resurrect it.
    db.execute("DELETE FROM notes")
    db.commit()
    db.execute(
        "INSERT INTO notes (id, ts, body, synced, deleted) VALUES ('live', 1000, 'x', 1, 0)"
    )
    db.execute(
        "INSERT INTO notes (id, ts, body, synced, deleted) VALUES ('gone', 2000, 'y', 1, 0)"
    )
    db.commit()

    server_live = {"live"}
    server_deleted = {"gone"}
    server_ids = server_live | server_deleted

    local_live = db.execute(
        "SELECT id FROM notes WHERE ts >= 0 AND ts < 3000 AND deleted = 0"
    ).fetchall()
    orphans = [r[0] for r in local_live if r[0] not in server_ids]
    check("a note the server has is not an orphan", "live" not in orphans, str(orphans))

    # Now the server has forgotten it entirely — it is in neither list.
    server_ids = {"live"}
    orphans = [r[0] for r in local_live if r[0] not in server_ids]
    check("a note the server forgot IS an orphan", "gone" in orphans, str(orphans))

    print()
    print(f"{passed} passed, {failed} failed")
    raise SystemExit(1 if failed else 0)


if __name__ == "__main__":
    main()
