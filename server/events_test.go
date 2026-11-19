package main

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"testing"
	"time"

	"github.com/coder/websocket"
)

// newTestServer builds a server on a temporary database.
func newTestServer(t *testing.T) *server {
	t.Helper()

	store, err := OpenStore(filepath.Join(t.TempDir(), "notes.db"))
	if err != nil {
		t.Fatalf("open store: %v", err)
	}
	t.Cleanup(func() { store.Close() })

	srv := &server{store: store, hub: newHub()}
	t.Cleanup(func() { srv.hub.close() })

	return srv
}

// connectClient opens a WebSocket against the server's /events route.
func connectClient(t *testing.T, srv *server) *websocket.Conn {
	t.Helper()

	ts := httptest.NewServer(srv.routes())
	t.Cleanup(ts.Close)

	url := "ws" + ts.URL[len("http"):] + "/events"
	conn, _, err := websocket.Dial(context.Background(), url, nil)
	if err != nil {
		t.Fatalf("dial: %v", err)
	}
	t.Cleanup(func() { conn.CloseNow() })

	return conn
}

// readEvent waits for the next event on a connection.
func readEvent(t *testing.T, conn *websocket.Conn) Event {
	t.Helper()

	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()

	_, data, err := conn.Read(ctx)
	if err != nil {
		t.Fatalf("read: %v", err)
	}

	var event Event
	if err := json.Unmarshal(data, &event); err != nil {
		t.Fatalf("unmarshal %q: %v", string(data), err)
	}
	return event
}

// TestSettingsEventCarriesValues checks that a settings write pushes the new
// values to the clients, on the settings event and not the notes one.
func TestSettingsEventCarriesValues(t *testing.T) {
	srv := newTestServer(t)
	conn := connectClient(t, srv)

	body := bytes.NewBufferString(
		`{"cleanupEnabled":true,"cleanupIntervalDays":180,"writeId":"write-1"}`,
	)
	req := httptest.NewRequest("PUT", "/settings", body)
	req.Header.Set("Content-Type", "application/json")
	rec := httptest.NewRecorder()
	srv.routes().ServeHTTP(rec, req)

	if rec.Code != http.StatusOK {
		t.Fatalf("PUT /settings = %d, want 200", rec.Code)
	}

	event := readEvent(t, conn)

	if event.Type != EventSettingsChanged {
		t.Errorf("event type = %q, want %q", event.Type, EventSettingsChanged)
	}
	if event.Settings == nil {
		t.Fatal("event carried no settings")
	}
	if !event.Settings.CleanupEnabled {
		t.Error("cleanupEnabled = false, want true")
	}
	if event.Settings.CleanupIntervalDays != 180 {
		t.Errorf(
			"cleanupIntervalDays = %d, want 180",
			event.Settings.CleanupIntervalDays,
		)
	}
	if event.WriteID != "write-1" {
		t.Errorf("writeId = %q, want %q", event.WriteID, "write-1")
	}
}

// TestNoteEventIsSeparate checks that a note write pushes the notes event and
// not the settings one. The two must not share a signal.
func TestNoteEventIsSeparate(t *testing.T) {
	srv := newTestServer(t)
	conn := connectClient(t, srv)

	body := bytes.NewBufferString(
		`{"id":"note-1","ts":1700000000000,"body":"hello","writeId":"write-2"}`,
	)
	req := httptest.NewRequest("POST", "/notes", body)
	req.Header.Set("Content-Type", "application/json")
	rec := httptest.NewRecorder()
	srv.routes().ServeHTTP(rec, req)

	if rec.Code != http.StatusOK {
		t.Fatalf("POST /notes = %d, want 200", rec.Code)
	}

	event := readEvent(t, conn)

	if event.Type != EventDataChanged {
		t.Errorf("event type = %q, want %q", event.Type, EventDataChanged)
	}
	if event.Settings != nil {
		t.Error("a notes event carried settings")
	}
	if event.WriteID != "write-2" {
		t.Errorf("writeId = %q, want %q", event.WriteID, "write-2")
	}
}

// TestSettingsWriteDefersSweep checks the grace window: a sweep that falls
// shortly after a settings write waits, so it uses the new interval.
func TestSettingsWriteDefersSweep(t *testing.T) {
	srv := newTestServer(t)

	now := time.Now()
	if srv.settingsJustWritten(now) {
		t.Error("a fresh server reported a recent settings write")
	}

	srv.noteSettingsWrite(now)

	if !srv.settingsJustWritten(now.Add(30 * time.Second)) {
		t.Error("a sweep 30s after the write was not deferred")
	}
	if !srv.settingsJustWritten(now.Add(cleanupSettingsGrace - time.Second)) {
		t.Error("a sweep just inside the grace window was not deferred")
	}
	if srv.settingsJustWritten(now.Add(cleanupSettingsGrace + time.Second)) {
		t.Error("a sweep past the grace window was deferred")
	}
}

// TestCleanupLogsInterval checks that the sweep names the interval it used,
// so a deletion is never a mystery.
func TestCleanupLogsInterval(t *testing.T) {
	srv := newTestServer(t)

	settings := CleanupSettings{CleanupEnabled: true, CleanupIntervalDays: 90}
	if err := srv.store.SaveCleanupSettings(settings); err != nil {
		t.Fatalf("save settings: %v", err)
	}

	now := time.Now()
	// The recorded run must be a different day, or the sweep is not due.
	if err := srv.store.SetSetting(settingCleanupLastRun, "2000-01-01"); err != nil {
		t.Fatalf("set last run: %v", err)
	}

	if !runCleanup(srv.store, now) {
		t.Fatal("the sweep did not run")
	}

	stored, err := srv.store.CleanupSettings()
	if err != nil {
		t.Fatalf("read settings: %v", err)
	}
	if stored.CleanupIntervalDays != 90 {
		t.Errorf(
			"cleanupIntervalDays = %d, want 90",
			stored.CleanupIntervalDays,
		)
	}
}

// TestBroadcastKeepsClients checks that a broadcast does not drop the
// clients it was sent to. The write used to run on the request context, which
// is cancelled when the handler returns; a failed write was then read as
// "the client is gone" and the connection was closed.
func TestBroadcastKeepsClients(t *testing.T) {
	srv := newTestServer(t)
	conn := connectClient(t, srv)

	for i := 0; i < 5; i++ {
		srv.hub.broadcast(Event{Type: EventSettingsChanged})
	}

	// The connection must still be usable.
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()

	_, _, err := conn.Read(ctx)
	if err != nil {
		t.Fatalf("the client was dropped after a broadcast: %v", err)
	}
}
