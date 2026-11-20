package main

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/url"
	"strconv"
	"sync/atomic"
	"time"

	"github.com/coder/websocket"
)

type server struct {
	store *Store
	hub   *hub
	op    operationLock

	// A sweep inside the grace window after a settings write waits, so it
	// uses the new interval rather than the one it is replacing.
	lastSettingsWrite atomic.Int64

	// Sweep hold for the seeding script: pauses the sweep without touching
	// the cleanup settings (the seed must not change the very interval the
	// user is testing).
	sweepHoldUntil atomic.Int64
}

func (s *server) noteSettingsWrite(now time.Time) {
	s.lastSettingsWrite.Store(now.UnixMilli())
}

func (s *server) settingsJustWritten(now time.Time) bool {
	last := s.lastSettingsWrite.Load()
	if last == 0 {
		return false
	}
	return now.Sub(time.UnixMilli(last)) < cleanupSettingsGrace
}

// Used by the seed script: a sweep in the middle of seeding would delete the
// notes as they go in.
func (s *server) holdSweeps(now time.Time, forHowLong time.Duration) {
	s.sweepHoldUntil.Store(now.Add(forHowLong).UnixMilli())
}

func (s *server) releaseSweeps() {
	s.sweepHoldUntil.Store(0)
}

func (s *server) sweepsAreHeld(now time.Time) bool {
	until := s.sweepHoldUntil.Load()
	if until == 0 {
		return false
	}
	return now.UnixMilli() < until
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	if err := json.NewEncoder(w).Encode(v); err != nil {
		log.Printf("write json: %v", err)
	}
}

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

// The write id is opaque to the server; it is only carried so the writer
// can recognise its own broadcast.
func parseWriteID(body []byte) string {
	var envelope struct {
		WriteID string `json:"writeId"`
	}
	if err := json.Unmarshal(body, &envelope); err != nil {
		return ""
	}
	return envelope.WriteID
}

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

// PUT /settings: stores the shared cleanup configuration and pushes the new
// values to the other clients. Deliberately does NOT run a cleanup — the
// cleanup is driven by the date, and a settings write must never cause a
// sweep.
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

	writeID := parseWriteID(body)

	s.op.Lock()
	err = s.store.SaveCleanupSettings(settings)
	s.op.Unlock()
	if err != nil {
		log.Printf("save settings: %v", err)
		writeError(w, http.StatusInternalServerError, "could not save settings")
		return
	}

	s.noteSettingsWrite(time.Now())

	s.hub.broadcast(Event{
		Type:     EventSettingsChanged,
		Settings: &settings,
		WriteID:  writeID,
	})
	writeJSON(w, http.StatusOK, settings)
}

// GET /notes?from=<ms>&to=<ms>: returns the live and deleted notes in the
// window plus the current revision. Deleted notes travel too: without
// them a stale client would keep showing a note the server has removed.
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

type noteList struct {
	Notes    []Note `json:"notes"`
	Deleted  []Note `json:"deleted"`
	Revision int64  `json:"revision"`
}

type noteWrite struct {
	Note
	WriteID string `json:"writeId,omitempty"`
}

// POST /notes: stores the note (idempotent by id), bumps the revision, and
// broadcasts. A deleted note refuses the write with 409 — the deletion wins.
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

	s.op.Lock()
	revision, err := s.store.BumpRevision()
	s.op.Unlock()
	if err != nil {
		log.Printf("bump revision: %v", err)
		writeError(w, http.StatusInternalServerError, "could not bump the revision")
		return
	}

	logDebug("notes revision %d", revision)

	s.hub.broadcast(Event{Type: EventDataChanged, WriteID: write.WriteID})

	// The revision goes back with the write so the client that made it can
	// record it and not pull everything because of its own write.
	writeJSON(w, http.StatusOK, noteWriteResponse{Note: stored, Revision: revision})
}

type noteWriteResponse struct {
	Note
	Revision int64 `json:"revision"`
}

// DELETE /notes/{id}: marks the note deleted; the row stays with its body
// so the deletion is a fact the server can report.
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

func (s *server) handleEvents(w http.ResponseWriter, r *http.Request) {
	conn, err := websocket.Accept(w, r, &websocket.AcceptOptions{
		// Personal LAN tool; cross-origin connections are expected.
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

func (h *hub) count() int {
	h.mu.Lock()
	defer h.mu.Unlock()
	return len(h.clients)
}

// handleVerifyConnection probes a candidate server URL so the app can check
// it before switching over.
//
// The probe hits the candidate's /health, so a URL that answers HTTP but is
// not a carpe server is rejected.
func (s *server) handleVerifyConnection(w http.ResponseWriter, r *http.Request) {
	body, err := readBody(r)
	if err != nil {
		writeError(w, http.StatusBadRequest, "body must be a verification object")
		return
	}

	var request struct {
		URL string `json:"url"`
	}
	if err := json.Unmarshal(body, &request); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}

	target, err := url.Parse(request.URL)
	if err != nil || (target.Scheme != "http" && target.Scheme != "https") {
		writeError(w, http.StatusBadRequest, "url must start with http:// or https://")
		return
	}
	if target.Host == "" {
		writeError(w, http.StatusBadRequest, "url must include a host")
		return
	}

	health := *target
	health.Path = "/health"
	health.RawQuery = ""

	client := &http.Client{Timeout: verifyTimeout}
	resp, err := client.Get(health.String())
	if err != nil {
		log.Printf("verify: %s: %v", health.String(), err)
		writeError(w, http.StatusBadGateway, fmt.Sprintf("could not reach %s: %v", request.URL, err))
		return
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		writeError(w, http.StatusBadGateway, fmt.Sprintf("%s answered %d", request.URL, resp.StatusCode))
		return
	}

	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

const verifyTimeout = 5 * time.Second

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
	mux.HandleFunc("POST /verify-connection", s.handleVerifyConnection)
	return s.logRequests(mux)
}

func (s *server) logRequests(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		start := time.Now()
		next.ServeHTTP(w, r)
		log.Printf("%s %s (%s)", r.Method, r.URL.RequestURI(), time.Since(start).Round(time.Millisecond))
	})
}

const shutdownTimeout = 5 * time.Second
