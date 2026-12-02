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

// single journal entry
// notes are immutable: id, ts and body never change after write
// deletion is a flag not a row removal, both sides mirror the same shape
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

CREATE TABLE IF NOT EXISTS stored_state (
  key   TEXT PRIMARY KEY NOT NULL,
  value TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_notes_ts ON notes (ts);
`

// opens or creates the db at path and applies the schema
func OpenStore(path string) (*Store, error) {
	db, err := sql.Open("sqlite", path)
	if err != nil {
		return nil, fmt.Errorf("open %s: %w", path, err)
	}

	// sqlite handles one writer at a time, single connection avoids SQLITE_BUSY under concurrent writes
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

// seeds today as the last cleanup run on a fresh db
// without this the first sweep would fire immediately on a fresh install with nothing to clean
// zone is written alongside date because the due check treats zone mismatch as "due"
// existing databases are left alone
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

// returns every note with from <= ts < to, oldest first
// live and deleted returned together, client applies the deleted flag locally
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

// increments the notes revision
// counts structural changes: insert, deletion, cleanup
// client caches last seen revision and pulls everything when server differs
// counter not timestamp because two changes in the same ms would be indistinguishable
func (s *Store) BumpRevision() (int64, error) {
	var current int64
	err := s.db.QueryRow(`SELECT value FROM stored_state WHERE key = ?`, settingNotesRevision).Scan(&current)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return 0, fmt.Errorf("read revision: %w", err)
	}

	next := current + 1
	if next >= revisionResetCeiling {
		// keeps the number tidy, reset is safe because client compares for inequality
		next = 1
	}

	if _, err := s.db.Exec(
		`INSERT INTO stored_state (key, value) VALUES (?, ?)
		 ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
		settingNotesRevision, strconv.FormatInt(next, 10),
	); err != nil {
		return 0, fmt.Errorf("write revision: %w", err)
	}

	return next, nil
}

// reads the notes revision, zero when never bumped
// every client reads zero as "something changed since you last looked"
func (s *Store) CurrentRevision() (int64, error) {
	var value string
	err := s.db.QueryRow(`SELECT value FROM stored_state WHERE key = ?`, settingNotesRevision).Scan(&value)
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

// stores a note, idempotent by id
// refuses to write a deleted note (ErrDeleted), bool reports if row was newly created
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

// marks a note as deleted, row stays with its body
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

// marks notes for cleanup and returns how many changed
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

// permanently removes notes marked before the given time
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

// reads a state row, empty string when unset
func (s *Store) GetSetting(key string) (string, error) {
	var value string
	err := s.db.QueryRow(`SELECT value FROM stored_state WHERE key = ?`, key).Scan(&value)
	if errors.Is(err, sql.ErrNoRows) {
		return "", nil
	}
	if err != nil {
		return "", fmt.Errorf("read setting %s: %w", key, err)
	}
	return value, nil
}

// writes a setting
func (s *Store) SetSetting(key, value string) error {
	_, err := s.db.Exec(
		`INSERT INTO stored_state (key, value) VALUES (?, ?)
		 ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
		key,
		value,
	)
	if err != nil {
		return fmt.Errorf("write setting %s: %w", key, err)
	}
	return nil
}
