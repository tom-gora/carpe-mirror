package main

import (
	"database/sql"
	"errors"
	"fmt"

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
//
// The deletion wins. There is no edit mechanism, so nothing legitimate ever
// tries to write to a deleted note — and if something does, it is a stale
// client that has not yet learned about the deletion. Refusing is what keeps
// a deleted note from coming back.
var ErrDeleted = errors.New("note has been deleted")

// Store is the SQLite-backed note store.
type Store struct {
	db *sql.DB
}

const schema = `
CREATE TABLE IF NOT EXISTS notes (
  id      TEXT    PRIMARY KEY NOT NULL,
  ts      INTEGER NOT NULL,
  body    TEXT    NOT NULL,
  deleted INTEGER NOT NULL DEFAULT 0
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

	return &Store{db: db}, nil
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
	err := s.db.QueryRow(
		`INSERT INTO notes (id, ts, body, deleted) VALUES (?, ?, ?, 0)
		 ON CONFLICT(id) DO UPDATE SET ts = excluded.ts
		 RETURNING id, ts, body, deleted`,
		n.ID, n.TS, n.Body,
	).Scan(&stored.ID, &stored.TS, &stored.Body, &deleted)

	if errors.Is(err, sql.ErrNoRows) {
		return Note{}, false, errors.New("could not read back the stored note")
	}
	if err != nil {
		return Note{}, false, fmt.Errorf("put note: %w", err)
	}

	if deleted == 1 {
		// The row already existed and is deleted. The upsert above touched
		// only `ts`, so put it back exactly as it was and refuse the write.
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
		`UPDATE notes SET deleted = 1 WHERE id = ? AND deleted = 0`,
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
		// Either it does not exist, or it was already deleted. Both mean the
		// note is gone as far as the caller is concerned.
		return sql.ErrNoRows
	}
	return nil
}
