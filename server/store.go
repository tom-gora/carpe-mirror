package main

import (
	"database/sql"
	"errors"
	"fmt"
	"time"

	_ "modernc.org/sqlite"
)

// Note is a single journal entry.
//
// Notes are immutable: once written, a note's id, ts and body never change.
// The only thing that can happen to one is that it gets soft-deleted.
type Note struct {
	ID   string `json:"id"`
	TS   int64  `json:"ts"`
	Body string `json:"body"`
}

// Store is the SQLite-backed note store.
type Store struct {
	db *sql.DB
}

const schema = `
CREATE TABLE IF NOT EXISTS notes (
  id         TEXT    PRIMARY KEY NOT NULL,
  ts         INTEGER NOT NULL,
  body       TEXT    NOT NULL,
  deleted_at INTEGER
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

// ListNotes returns the live notes with from <= ts < to, oldest first.
//
// The bounds are plain epoch milliseconds. The server does no timezone maths —
// "today" is the client's notion of it, and the client computes the bounds.
func (s *Store) ListNotes(from, to int64) ([]Note, error) {
	rows, err := s.db.Query(
		`SELECT id, ts, body
		   FROM notes
		  WHERE deleted_at IS NULL AND ts >= ? AND ts < ?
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
		if err := rows.Scan(&n.ID, &n.TS, &n.Body); err != nil {
			return nil, fmt.Errorf("scan note: %w", err)
		}
		notes = append(notes, n)
	}
	return notes, rows.Err()
}

// PutNote stores a note.
//
// The id is assigned by the client, so pushing the same note twice is
// harmless: the second attempt is ignored rather than creating a duplicate.
//
// If a note with the same id already exists, the stored version is returned
// unchanged — notes are immutable, so there is nothing to merge.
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
	err := s.db.QueryRow(
		`INSERT INTO notes (id, ts, body) VALUES (?, ?, ?)
		 ON CONFLICT(id) DO NOTHING
		 RETURNING id, ts, body`,
		n.ID, n.TS, n.Body,
	).Scan(&stored.ID, &stored.TS, &stored.Body)

	if errors.Is(err, sql.ErrNoRows) {
		// The note already existed. Return what is stored.
		err := s.db.QueryRow(
			`SELECT id, ts, body FROM notes WHERE id = ?`, n.ID,
		).Scan(&stored.ID, &stored.TS, &stored.Body)
		if err != nil {
			return Note{}, false, fmt.Errorf("read existing note: %w", err)
		}
		return stored, false, nil
	}
	if err != nil {
		return Note{}, false, fmt.Errorf("put note: %w", err)
	}

	return stored, true, nil
}

// DeleteNote soft-deletes a note.
//
// The row stays, with deleted_at set, so the deletion is a fact the server
// can report rather than a disappearance. Live queries filter these out.
func (s *Store) DeleteNote(id string) error {
	now := time.Now().UnixMilli()
	res, err := s.db.Exec(
		`UPDATE notes SET deleted_at = ? WHERE id = ? AND deleted_at IS NULL`,
		now, id,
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
