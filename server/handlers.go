package main

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"io"
	"log"
	"net/http"
	"strconv"
	"time"

	"github.com/coder/websocket"
)

type server struct {
	store *Store
	hub   *hub
	op    operationLock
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

func readBody(r *http.Request) ([]byte, error) {
	defer r.Body.Close()
	return io.ReadAll(r.Body)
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

func (s *server) handleGetSettings(w http.ResponseWriter, r *http.Request) {
	s.op.Lock()
	settings, err := s.store.CleanupSettings()
	s.op.Unlock()
	if err != nil {
		log.Printf("read settings: %v", err)
		writeError(w, http.StatusInternalServerError, "could not read settings")
		return
	}
	writeJSON(w, http.StatusOK, settings)
}

// handlePutSettings saves the shared cleanup configuration.
//
// It stores the settings and tells the other clients that something changed.
// It deliberately does not run a cleanup and does not schedule one: the
// cleanup is driven by the date, and a settings write must never cause a
// sweep. The next sweep happens at the next midnight the server was already
// going to sweep at, using whatever interval is stored by then.
func (s *server) handlePutSettings(w http.ResponseWriter, r *http.Request) {
	body, err := readBody(r)
	if err != nil {
		writeError(w, http.StatusBadRequest, "body must be a settings object")
		return
	}
	settings, err := parseCleanupSettings(body)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}

	s.op.Lock()
	err = s.store.SaveCleanupSettings(settings)
	s.op.Unlock()
	if err != nil {
		log.Printf("save settings: %v", err)
		writeError(w, http.StatusInternalServerError, "could not save settings")
		return
	}

	s.hub.broadcast(r.Context(), Event{Type: EventDataChanged})
	writeJSON(w, http.StatusOK, settings)
}

// handleListNotes returns the notes in the requested range.
//
// Query parameters:
//
//	from  epoch ms, inclusive
//	to    epoch ms, exclusive
//
// The response carries both the live notes and the deleted ones. The client
// needs the deleted ones to apply the deletion locally — otherwise a stale
// client would keep showing a note the server has already removed, and would
// push it back.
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

	s.op.Lock()
	notes, err := s.store.ListNotes(from, to)
	s.op.Unlock()
	if err != nil {
		log.Printf("list notes: %v", err)
		writeError(w, http.StatusInternalServerError, "could not read notes")
		return
	}

	live := []Note{}
	deleted := []Note{}
	for _, n := range notes {
		if n.Deleted {
			deleted = append(deleted, n)
		} else {
			live = append(live, n)
		}
	}

	logDebug("listed %d live and %d deleted note(s) in [%d, %d)", len(live), len(deleted), from, to)

	writeJSON(w, http.StatusOK, noteList{Notes: live, Deleted: deleted})
}

// noteList is what GET /notes returns.
type noteList struct {
	// Notes that are alive.
	Notes []Note `json:"notes"`
	// Notes that have been deleted. The client marks its own copies of these
	// deleted so they are never displayed, and never pushed back.
	Deleted []Note `json:"deleted"`
}

// handlePutNote stores a note.
//
// The body is {"id": "...", "ts": 1234567890, "body": "..."}.
// The id is assigned by the client, so this is idempotent.
//
// A note that has been deleted cannot be written again — the deletion wins.
// The response is 409 in that case, so the client learns that its copy is
// gone rather than believing the write succeeded.
func (s *server) handlePutNote(w http.ResponseWriter, r *http.Request) {
	var note Note
	if err := json.NewDecoder(r.Body).Decode(&note); err != nil {
		writeError(w, http.StatusBadRequest, "body must be a note object")
		return
	}

	s.op.Lock()
	stored, created, err := s.store.PutNote(note)
	s.op.Unlock()
	if errors.Is(err, ErrMarkedForCleanup) {
		writeError(w, http.StatusConflict, "note is marked for cleanup")
		return
	}
	if errors.Is(err, ErrDeleted) {
		logDebug("note %s is deleted — refusing the write", note.ID)
		writeError(w, http.StatusConflict, "note has been deleted")
		return
	}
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

// handleDeleteNote marks a note as deleted.
//
// The row stays, with its body, so the deletion is a fact the server can
// report rather than a disappearance. Other clients learn about it on their
// next pull.
func (s *server) handleDeleteNote(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	if id == "" {
		writeError(w, http.StatusBadRequest, "note id is required")
		return
	}

	s.op.Lock()
	err := s.store.DeleteNote(id)
	s.op.Unlock()
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			writeError(w, http.StatusNotFound, "no such note")
			return
		}
		log.Printf("delete note: %v", err)
		writeError(w, http.StatusInternalServerError, "could not delete note")
		return
	}

	logDebug("marked note %s deleted", id)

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
	mux.HandleFunc("GET /settings", s.handleGetSettings)
	mux.HandleFunc("PUT /settings", s.handlePutSettings)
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
