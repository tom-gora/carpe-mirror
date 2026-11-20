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
// Deletion is a flag, not a row removal — both sides mirror the same shape.
type Note struct {
	ID      string `json:"id"`
	TS      int64  `json:"ts"`
	Body    string `json:"body"`
	Deleted bool   `json:"deleted"`
}

var ErrDeleted = errors.New("note has been deleted")

var ErrMarkedForCleanup = errors.New("note is marked for cleanup")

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

// ListNotes returns every note with `from <= ts < to`, oldest first. Live
// and deleted are returned together; the client applies the `deleted` flag
// locally.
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

// BumpRevision increments the notes revision.
//
// The revision counts the structural changes to the notes — an insert, a
// deletion, or the cleanup. The client caches the last revision it has
// seen and pulls everything when the server's differs, because a
// structural change is the only thing that can add or remove a day.
//
// A counter rather than a timestamp because two changes in the same
// millisecond would be indistinguishable otherwise.
func (s *Store) BumpRevision() (int64, error) {
	var current int64
	err := s.db.QueryRow(`SELECT value FROM settings WHERE key = ?`, settingNotesRevision).Scan(&current)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return 0, fmt.Errorf("read revision: %w", err)
	}

	next := current + 1
	if next >= revisionResetCeiling {
		// Keeps the number tidy. A reset is safe because the client compares
		// for *inequality* — it sees a different number, pulls, stores, done.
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

// CurrentRevision reads the notes revision. Zero when never bumped — every
// client reads that as "something changed since you last looked".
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

// PutNote stores a note. Idempotent by id. Refuses to write a deleted
// note (ErrDeleted). The bool reports whether the row was newly created.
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

// DeleteNote marks a note as deleted; the row stays with its body.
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

// GetSetting reads a setting; empty string when unset.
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
