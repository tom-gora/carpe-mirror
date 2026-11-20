package main

import (
	"database/sql"
	"errors"
	"fmt"
	"strconv"
	"strings"
	"time"

	_ "modernc.org/sqlite"
)

// Note is a single journal entry.
//
// Notes are immutable: once written, a note's id, ts and body never change.
// The only thing that can happen to one is that it gets marked deleted.
//
// A deleted note keeps its row — and its body — so the deletion is a fact the
// server can report rather than a disappearance. Both sides mirror this
// shape exactly: id, ts, body, deleted.
type Note struct {
	ID      string `json:"id"`
	TS      int64  `json:"ts"`
	Body    string `json:"body"`
	Deleted bool   `json:"deleted"`
}

// ErrDeleted is returned when a write targets a note that has been deleted.
var ErrDeleted = errors.New("note has been deleted")

// ErrMarkedForCleanup is returned when a write targets a note marked for cleanup.
var ErrMarkedForCleanup = errors.New("note is marked for cleanup")

// Store is the SQLite-backed note store.
type Store struct {
	db *sql.DB
}

const schema = `
CREATE TABLE IF NOT EXISTS notes (
  id      TEXT    PRIMARY KEY NOT NULL,
  ts      INTEGER NOT NULL,
  body    TEXT    NOT NULL,
  deleted INTEGER NOT NULL DEFAULT 0,
  marked_for_cleanup_at INTEGER
);

CREATE TABLE IF NOT EXISTS settings (
  key   TEXT PRIMARY KEY NOT NULL,
  value TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_notes_ts ON notes (ts);
`

// OpenStore opens (or creates) the database at path and applies the schema.
func OpenStore(path string) (*Store, error) {
	db, err := sql.Open("sqlite", path)
	if err != nil {
		return nil, fmt.Errorf("open %s: %w", path, err)
	}

	// SQLite handles one writer at a time. Keeping the pool to a single
	// connection avoids SQLITE_BUSY under concurrent writes.
	db.SetMaxOpenConns(1)

	if _, err := db.Exec(schema); err != nil {
		db.Close()
		return nil, fmt.Errorf("apply schema: %w", err)
	}

	if _, err := db.Exec(
		`ALTER TABLE notes ADD COLUMN marked_for_cleanup_at INTEGER`,
	); err != nil {
		// The column already exists on an existing database.
		if !strings.Contains(err.Error(), "duplicate column name") {
			db.Close()
			return nil, fmt.Errorf("migrate notes: %w", err)
		}
	}

	store := &Store{db: db}
	if err := store.anchorCleanupCycle(time.Now()); err != nil {
		db.Close()
		return nil, err
	}

	return store, nil
}

// anchorCleanupCycle starts the daily cleanup cycle on the day the database
// is born.
//
// A fresh database has no history to sweep and the app was not in use
// yesterday, so there is nothing to clean up yet. Recording today as the last
// run means the first real sweep happens at the next midnight, rather than
// the moment the server starts.
//
// The zone is written alongside the date, because the due check compares the
// recorded zone against the current one and treats a mismatch as due. A date
// without a zone would read as a mismatch and fire immediately.
//
// An existing database is left alone: its cycle is already anchored.
func (s *Store) anchorCleanupCycle(now time.Time) error {
	lastRun, err := s.GetSetting(settingCleanupLastRun)
	if err != nil {
		return fmt.Errorf("read %s: %w", settingCleanupLastRun, err)
	}
	if lastRun != "" {
		return nil
	}

	if err := s.SetSetting(settingCleanupLastRun, localDate(now)); err != nil {
		return err
	}
	if err := s.SetSetting(settingCleanupLastZone, localZone(now)); err != nil {
		return err
	}
	return nil
}

func (s *Store) Close() error {
	return s.db.Close()
}

// ListNotes returns every note with from <= ts < to, oldest first.
//
// Live and deleted notes are returned together, each carrying its own
// `deleted` flag. The client needs both: the live ones to display, and the
// deleted ones so it can apply the deletion locally.
//
// The bounds are plain epoch milliseconds. The server does no timezone maths —
// "today" is the client's notion of it, and the client computes the bounds.
func (s *Store) ListNotes(from, to int64) ([]Note, error) {
	rows, err := s.db.Query(
		`SELECT id, ts, body, deleted
		   FROM notes
		  WHERE ts >= ? AND ts < ?
		    AND marked_for_cleanup_at IS NULL
		  ORDER BY ts ASC, id ASC`,
		from, to,
	)
	if err != nil {
		return nil, fmt.Errorf("list notes: %w", err)
	}
	defer rows.Close()

	notes := []Note{}
	for rows.Next() {
		var n Note
		var deleted int
		if err := rows.Scan(&n.ID, &n.TS, &n.Body, &deleted); err != nil {
			return nil, fmt.Errorf("scan note: %w", err)
		}
		n.Deleted = deleted == 1
		notes = append(notes, n)
	}
	return notes, rows.Err()
}

// BumpRevision increments the notes revision and returns the new value.
//
// The revision counts the structural changes to the notes: an insert, a
// deletion, and the cleanup. A client compares the revision it last saw
// against the current one, and pulls everything when they differ — because a
// structural change is the only thing that can add or remove a day from its
// history.
//
// A counter rather than a timestamp, because two changes in the same
// millisecond would be indistinguishable with a timestamp.
//
// The read and the write are one operation as far as other goroutines are
// concerned, because the store holds a single connection.
func (s *Store) BumpRevision() (int64, error) {
	var current int64
	err := s.db.QueryRow(`SELECT value FROM settings WHERE key = ?`, settingNotesRevision).Scan(&current)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return 0, fmt.Errorf("read revision: %w", err)
	}

	next := current + 1

	// The counter is reset now and then so it cannot grow without bound.
	//
	// A reset is safe because the client compares for *inequality*, not for
	// "the server is ahead". It sees a different number, pulls everything
	// once, stores the new number and is back in step.
	//
	// The ceiling is far above anything real — it would take a million
	// writes a second for two hundred thousand years — so this is about
	// keeping the number tidy, not about overflow.
	if next >= revisionResetCeiling {
		next = 1
	}

	if _, err := s.db.Exec(
		`INSERT INTO settings (key, value) VALUES (?, ?)
		 ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
		settingNotesRevision, strconv.FormatInt(next, 10),
	); err != nil {
		return 0, fmt.Errorf("write revision: %w", err)
	}

	return next, nil
}

// CurrentRevision reads the notes revision.
//
// Zero when it has never been bumped, which every client reads as "there has
// been a change since you last looked".
func (s *Store) CurrentRevision() (int64, error) {
	var value string
	err := s.db.QueryRow(`SELECT value FROM settings WHERE key = ?`, settingNotesRevision).Scan(&value)
	if errors.Is(err, sql.ErrNoRows) {
		return 0, nil
	}
	if err != nil {
		return 0, fmt.Errorf("read revision: %w", err)
	}

	n, err := strconv.ParseInt(value, 10, 64)
	if err != nil {
		return 0, nil
	}
	return n, nil
}

// PutNote stores a note.
//
// The id is assigned by the client, so pushing the same note twice is
// harmless: the second attempt finds the existing row and leaves it alone.
//
// If the note has been deleted, the write is refused with ErrDeleted. There
// is no edit mechanism, so the only thing that can arrive here for a deleted
// note is a stale client that has not learned about the deletion yet.
//
// The second return value reports whether the note was newly created (true)
// or already existed (false).
func (s *Store) PutNote(n Note) (Note, bool, error) {
	if n.ID == "" {
		return Note{}, false, errors.New("note id is required")
	}
	if n.Body == "" {
		return Note{}, false, errors.New("note body is required")
	}

	var stored Note
	var deleted int
	var markedForCleanupAt sql.NullInt64
	err := s.db.QueryRow(
		`INSERT INTO notes (id, ts, body, deleted, marked_for_cleanup_at)
		 VALUES (?, ?, ?, 0, NULL)
		 ON CONFLICT(id) DO UPDATE SET ts = excluded.ts
		 RETURNING id, ts, body, deleted, marked_for_cleanup_at`,
		n.ID, n.TS, n.Body,
	).Scan(&stored.ID, &stored.TS, &stored.Body, &deleted, &markedForCleanupAt)

	if errors.Is(err, sql.ErrNoRows) {
		return Note{}, false, errors.New("could not read back the stored note")
	}
	if err != nil {
		return Note{}, false, fmt.Errorf("put note: %w", err)
	}

	if markedForCleanupAt.Valid {
		return Note{}, false, ErrMarkedForCleanup
	}
	if deleted == 1 {
		return Note{}, false, ErrDeleted
	}

	stored.Deleted = false
	return stored, true, nil
}

// DeleteNote marks a note as deleted.
//
// The row stays — with its body — so the deletion is a fact the server can
// report rather than a disappearance. Live queries filter these out.
func (s *Store) DeleteNote(id string) error {
	res, err := s.db.Exec(
		`UPDATE notes SET deleted = 1
		  WHERE id = ? AND deleted = 0 AND marked_for_cleanup_at IS NULL`,
		id,
	)
	if err != nil {
		return fmt.Errorf("delete note: %w", err)
	}

	n, err := res.RowsAffected()
	if err != nil {
		return fmt.Errorf("delete note: %w", err)
	}
	if n == 0 {
		return sql.ErrNoRows
	}
	return nil
}

// MarkNotesOlderThan marks notes for cleanup and returns how many changed.
func (s *Store) MarkNotesOlderThan(cutoff int64, markedAt int64) (int64, error) {
	res, err := s.db.Exec(
		`UPDATE notes
		    SET marked_for_cleanup_at = ?
		  WHERE ts < ? AND marked_for_cleanup_at IS NULL`,
		markedAt,
		cutoff,
	)
	if err != nil {
		return 0, fmt.Errorf("mark notes: %w", err)
	}
	return res.RowsAffected()
}

// DeleteMarkedBefore permanently removes notes marked before the given time.
func (s *Store) DeleteMarkedBefore(before int64) (int64, error) {
	res, err := s.db.Exec(
		`DELETE FROM notes
		  WHERE marked_for_cleanup_at IS NOT NULL AND marked_for_cleanup_at < ?`,
		before,
	)
	if err != nil {
		return 0, fmt.Errorf("delete marked notes: %w", err)
	}
	return res.RowsAffected()
}

// GetSetting reads a setting, returning an empty string when it is unset.
func (s *Store) GetSetting(key string) (string, error) {
	var value string
	err := s.db.QueryRow(`SELECT value FROM settings WHERE key = ?`, key).Scan(&value)
	if errors.Is(err, sql.ErrNoRows) {
		return "", nil
	}
	if err != nil {
		return "", fmt.Errorf("read setting %s: %w", key, err)
	}
	return value, nil
}

// SetSetting writes a setting.
func (s *Store) SetSetting(key, value string) error {
	_, err := s.db.Exec(
		`INSERT INTO settings (key, value) VALUES (?, ?)
		 ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
		key,
		value,
	)
	if err != nil {
		return fmt.Errorf("write setting %s: %w", key, err)
	}
	return nil
}
