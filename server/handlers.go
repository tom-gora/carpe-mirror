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
	"sync/atomic"
	"time"

	"github.com/coder/websocket"
)

type server struct {
	store *Store
	hub   *hub
	op    operationLock

	// lastSettingsWrite is when the shared settings were last written.
	// A sweep that falls inside the grace window after a write waits, so it
	// uses the new interval rather than the one it is replacing.
	lastSettingsWrite atomic.Int64

	// sweepHoldUntil is when a sweep is allowed to run again.
	//
	// The seeding script uses this to keep the server from sweeping the
	// history it is writing, moment by moment. It is deliberately separate
	// from the cleanup settings: the seed must not have to switch the
	// cleanup off and on again, because doing that would change the very
	// setting the user is testing.
	sweepHoldUntil atomic.Int64
}

// noteSettingsWrite records that the shared settings were just written.
func (s *server) noteSettingsWrite(now time.Time) {
	s.lastSettingsWrite.Store(now.UnixMilli())
}

// settingsJustWritten tells whether the settings were written recently
// enough that a sweep should wait for them.
func (s *server) settingsJustWritten(now time.Time) bool {
	last := s.lastSettingsWrite.Load()
	if last == 0 {
		return false
	}
	return now.Sub(time.UnixMilli(last)) < cleanupSettingsGrace
}

// holdSweeps stops the server from sweeping for a while.
//
// It is used by the seeding script, which writes a long history through the
// API. A sweep landing in the middle of that would delete the notes as they
// go in.
func (s *server) holdSweeps(now time.Time, forHowLong time.Duration) {
	s.sweepHoldUntil.Store(now.Add(forHowLong).UnixMilli())
}

// releaseSweeps lets the server sweep again straight away.
func (s *server) releaseSweeps() {
	s.sweepHoldUntil.Store(0)
}

// sweepsAreHeld tells whether a sweep should wait.
func (s *server) sweepsAreHeld(now time.Time) bool {
	until := s.sweepHoldUntil.Load()
	if until == 0 {
		return false
	}
	return now.UnixMilli() < until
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

// parseWriteID pulls the optional write id out of a request body.
//
// The id is how a client recognises a broadcast as its own, so it needs no
// particular format — it is opaque to the server. A client that sends none
// still works; it just cannot tell its own event from another's.
func parseWriteID(body []byte) string {
	var envelope struct {
		WriteID string `json:"writeId"`
	}
	if err := json.Unmarshal(body, &envelope); err != nil {
		return ""
	}
	return envelope.WriteID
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
// The body is {"cleanupEnabled": true, "cleanupIntervalDays": 30} plus an
// optional "writeId" that identifies this write.
//
// It stores the settings and pushes them to the other clients. It
// deliberately does not run a cleanup and does not schedule one: the cleanup
// is driven by the date, and a settings write must never cause a sweep.
//
// The push carries the new values, so a client applies them without fetching
// anything. The writeId is echoed back in the push, so the client that made
// the write recognises the event as its own and does not react to it.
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

	// The write id is optional, so an older client that does not send one
	// still works — it just cannot tell its own event apart from another's.
	writeID := parseWriteID(body)

	s.op.Lock()
	err = s.store.SaveCleanupSettings(settings)
	s.op.Unlock()
	if err != nil {
		log.Printf("save settings: %v", err)
		writeError(w, http.StatusInternalServerError, "could not save settings")
		return
	}

	// The settings were written; the next sweep will use the new interval.
	// A sweep that is due right now would otherwise race the write.
	s.noteSettingsWrite(time.Now())

	s.hub.broadcast(Event{
		Type:     EventSettingsChanged,
		Settings: &settings,
		WriteID:  writeID,
	})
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

	// The revision, so the client can tell whether anything structural has
	// happened since it last looked.
	s.op.Lock()
	revision, err := s.store.CurrentRevision()
	s.op.Unlock()
	if err != nil {
		log.Printf("read revision: %v", err)
		writeError(w, http.StatusInternalServerError, "could not read the revision")
		return
	}

	logDebug("notes revision %d", revision)

	writeJSON(w, http.StatusOK, noteList{
		Notes:    live,
		Deleted:  deleted,
		Revision: revision,
	})
}

// noteList is what GET /notes returns.
type noteList struct {
	// Notes that are alive.
	Notes []Note `json:"notes"`
	// Notes that have been deleted. The client marks its own copies of these
	// deleted so they are never displayed, and never pushed back.
	Deleted []Note `json:"deleted"`
	// The notes revision.
	//
	// It counts the structural changes to the notes: an insert, a deletion,
	// and the cleanup. The client caches the revision it has seen and pulls
	// everything when the server's is higher, because a structural change is
	// the only thing that can add or remove a day from its history.
	Revision int64 `json:"revision"`
}

// noteWrite is the body of POST /notes.
//
// It is the note itself plus an optional write id. The id identifies this
// write to the client that made it, so it can recognise the broadcast as its
// own and not react to it.
type noteWrite struct {
	Note
	WriteID string `json:"writeId,omitempty"`
}

// handlePutNote stores a note.
//
// The body is {"id": "...", "ts": 1234567890, "body": "..."} plus an optional
// "writeId".
// The id is assigned by the client, so this is idempotent.
//
// A note that has been deleted cannot be written again — the deletion wins.
// The response is 409 in that case, so the client learns that its copy is
// gone rather than believing the write succeeded.
func (s *server) handlePutNote(w http.ResponseWriter, r *http.Request) {
	var write noteWrite
	if err := json.NewDecoder(r.Body).Decode(&write); err != nil {
		writeError(w, http.StatusBadRequest, "body must be a note object")
		return
	}
	note := write.Note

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

	// A new note is a structural change: it may have landed on a day the
	// other clients have never seen.
	s.op.Lock()
	revision, err := s.store.BumpRevision()
	s.op.Unlock()
	if err != nil {
		log.Printf("bump revision: %v", err)
		writeError(w, http.StatusInternalServerError, "could not bump the revision")
		return
	}

	logDebug("notes revision %d", revision)

	// Tell any other clients that something changed.
	s.hub.broadcast(Event{Type: EventDataChanged, WriteID: write.WriteID})

	// The revision goes back with the write, so the client that made it can
	// record it and not pull everything because of its own write.
	writeJSON(w, http.StatusOK, noteWriteResponse{Note: stored, Revision: revision})
}

// noteWriteResponse is what POST /notes returns.
type noteWriteResponse struct {
	Note
	// The notes revision after this write.
	Revision int64 `json:"revision"`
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

	// A deletion is a structural change: it may have emptied a day.
	s.op.Lock()
	revision, err := s.store.BumpRevision()
	s.op.Unlock()
	if err != nil {
		log.Printf("bump revision: %v", err)
		writeError(w, http.StatusInternalServerError, "could not bump the revision")
		return
	}

	logDebug("notes revision %d", revision)

	s.hub.broadcast(Event{Type: EventDataChanged})
	w.WriteHeader(http.StatusNoContent)
}

// handleHoldSweeps stops the server from sweeping for a while.
//
// The body is {"seconds": 300}. It exists for the seeding script, which
// writes a long history through the API and would otherwise have the
// cleanup delete the notes as they go in.
//
// It deliberately does not touch the cleanup settings. The seed must not have
// to switch the cleanup off and on again, because that would change the very
// setting the user is testing.
func (s *server) handleHoldSweeps(w http.ResponseWriter, r *http.Request) {
	body, err := readBody(r)
	if err != nil {
		writeError(w, http.StatusBadRequest, "body must be a hold object")
		return
	}

	var hold struct {
		Seconds int `json:"seconds"`
	}
	if err := json.Unmarshal(body, &hold); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}

	// A hold that is not asked for means "release the hold now".
	if hold.Seconds <= 0 {
		s.releaseSweeps()
		writeJSON(w, http.StatusOK, map[string]any{"held": false})
		return
	}

	duration := time.Duration(hold.Seconds) * time.Second
	s.holdSweeps(time.Now(), duration)
	log.Printf("cleanup: holding sweeps for %s", duration)
	writeJSON(w, http.StatusOK, map[string]any{
		"held":  true,
		"until": time.Now().Add(duration).Format(time.RFC3339),
	})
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
	mux.HandleFunc("POST /cleanup/hold", s.handleHoldSweeps)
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
