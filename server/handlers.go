package main

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"log"
	"net/http"
	"strconv"
	"time"

	"github.com/coder/websocket"
)

type server struct {
	store *Store
	hub   *hub
}

// writeJSON writes v as a JSON response with the given status code.
func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	if err := json.NewEncoder(w).Encode(v); err != nil {
		log.Printf("write json: %v", err)
	}
}

// writeError writes a JSON error response.
func writeError(w http.ResponseWriter, status int, message string) {
	writeJSON(w, status, map[string]string{"error": message})
}

func mustJSON(v any) []byte {
	b, err := json.Marshal(v)
	if err != nil {
		log.Printf("marshal: %v", err)
		return []byte("{}")
	}
	return b
}

// handleHealth is a trivial liveness check.
func (s *server) handleHealth(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

// handleListNotes returns the live notes in the requested range.
//
// Query parameters:
//
//	from  epoch ms, inclusive
//	to    epoch ms, exclusive
func (s *server) handleListNotes(w http.ResponseWriter, r *http.Request) {
	from, err := strconv.ParseInt(r.URL.Query().Get("from"), 10, 64)
	if err != nil {
		writeError(w, http.StatusBadRequest, "from must be epoch milliseconds")
		return
	}
	to, err := strconv.ParseInt(r.URL.Query().Get("to"), 10, 64)
	if err != nil {
		writeError(w, http.StatusBadRequest, "to must be epoch milliseconds")
		return
	}
	if to <= from {
		writeError(w, http.StatusBadRequest, "to must be greater than from")
		return
	}

	notes, err := s.store.ListNotes(from, to)
	if err != nil {
		log.Printf("list notes: %v", err)
		writeError(w, http.StatusInternalServerError, "could not read notes")
		return
	}

	logDebug("listed %d note(s) in [%d, %d)", len(notes), from, to)

	writeJSON(w, http.StatusOK, notes)
}

// handlePutNote stores a note.
//
// The body is {"id": "...", "ts": 1234567890, "body": "..."}.
// The id is assigned by the client, so this is idempotent.
func (s *server) handlePutNote(w http.ResponseWriter, r *http.Request) {
	var note Note
	if err := json.NewDecoder(r.Body).Decode(&note); err != nil {
		writeError(w, http.StatusBadRequest, "body must be a note object")
		return
	}

	stored, created, err := s.store.PutNote(note)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}

	if created {
		logDebug("created note %s (ts %d)", stored.ID, stored.TS)
	} else {
		logDebug("note %s already existed — ignored", stored.ID)
	}

	// Tell any other clients that something changed.
	s.hub.broadcast(r.Context(), Event{Type: EventDataChanged})

	writeJSON(w, http.StatusOK, stored)
}

// handleDeleteNote soft-deletes a note.
func (s *server) handleDeleteNote(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	if id == "" {
		writeError(w, http.StatusBadRequest, "note id is required")
		return
	}

	if err := s.store.DeleteNote(id); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			writeError(w, http.StatusNotFound, "no such note")
			return
		}
		log.Printf("delete note: %v", err)
		writeError(w, http.StatusInternalServerError, "could not delete note")
		return
	}

	logDebug("deleted note %s", id)

	s.hub.broadcast(r.Context(), Event{Type: EventDataChanged})
	w.WriteHeader(http.StatusNoContent)
}

// handleEvents upgrades the connection and keeps it open, pushing an event
// whenever the notes change.
//
// The client is expected to disconnect when it goes away; the read loop below
// handles that and cleans up.
func (s *server) handleEvents(w http.ResponseWriter, r *http.Request) {
	conn, err := websocket.Accept(w, r, &websocket.AcceptOptions{
		// The server is a personal dev tool reachable from a phone on the
		// local network, so cross-origin connections are expected.
		InsecureSkipVerify: true,
	})
	if err != nil {
		log.Printf("events: accept: %v", err)
		return
	}
	defer conn.CloseNow()

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()

	s.hub.add(conn, cancel)
	defer s.hub.remove(conn)

	log.Printf("events: client connected (%d total)", s.hub.count())
	logDebug("websocket client connected")

	for {
		if _, _, err := conn.Read(ctx); err != nil {
			break
		}
	}

	log.Printf("events: client disconnected (%d total)", s.hub.count())
	logDebug("websocket client disconnected")
}

// count returns the number of connected clients.
func (h *hub) count() int {
	h.mu.Lock()
	defer h.mu.Unlock()
	return len(h.clients)
}

// routes returns the server's HTTP routes.
func (s *server) routes() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /health", s.handleHealth)
	mux.HandleFunc("GET /notes", s.handleListNotes)
	mux.HandleFunc("POST /notes", s.handlePutNote)
	mux.HandleFunc("DELETE /notes/{id}", s.handleDeleteNote)
	mux.HandleFunc("GET /events", s.handleEvents)
	return s.logRequests(mux)
}

// logRequests logs one line per request. This is a personal dev tool; a short
// log of what came in is the whole debugging story.
func (s *server) logRequests(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		start := time.Now()
		next.ServeHTTP(w, r)
		log.Printf("%s %s (%s)", r.Method, r.URL.RequestURI(), time.Since(start).Round(time.Millisecond))
	})
}

// shutdownTimeout is how long the server waits for in-flight requests when
// shutting down.
const shutdownTimeout = 5 * time.Second
