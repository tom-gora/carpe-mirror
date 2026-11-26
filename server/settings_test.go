package main

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
)

// TestSettingsWriteDefersTheNextSweep checks the grace window end to end.
//
// A sweep that falls shortly after a settings write waits, so it uses the new
// interval. Without the grace window, the sweep would use whichever interval
// happened to be stored when its tick landed - and a user who had just
// raised the interval to keep more notes would lose notes anyway.
func TestSettingsWriteDefersTheNextSweep(t *testing.T) {
	srv := newTestServer(t)

	// A sweep that is due right now.
	if err := srv.store.SetSetting(settingCleanupLastRun, "2000-01-01"); err != nil {
		t.Fatalf("set last run: %v", err)
	}

	// The user raises the interval to 365 days.
	body := bytes.NewBufferString(
		`{"cleanupEnabled":true,"cleanupIntervalDays":365,"writeId":"w1"}`,
	)
	req := httptest.NewRequest("PUT", "/settings", body)
	req.Header.Set("Content-Type", "application/json")
	rec := httptest.NewRecorder()
	srv.routes().ServeHTTP(rec, req)

	if rec.Code != http.StatusOK {
		t.Fatalf("PUT /settings = %d, want 200", rec.Code)
	}

	now := time.Now()
	if !srv.settingsJustWritten(now) {
		t.Error("the settings write was not recorded")
	}

	// The scheduler must therefore skip this tick.
	if !srv.settingsJustWritten(now.Add(30 * time.Second)) {
		t.Error("a tick 30s after the write would not be deferred")
	}

	// Once the grace window has passed, the sweep runs again and uses the
	// interval that is now stored.
	if srv.settingsJustWritten(now.Add(cleanupSettingsGrace + time.Second)) {
		t.Error("a tick past the grace window would still be deferred")
	}

	// And that interval is the new one.
	settings, err := srv.store.CleanupSettings()
	if err != nil {
		t.Fatalf("read settings: %v", err)
	}
	if settings.CleanupIntervalDays != 365 {
		t.Errorf(
			"the stored interval = %d, want 365",
			settings.CleanupIntervalDays,
		)
	}
}

// TestSettingsEventCarriesTheStoredValues checks that what the server pushes
// is what it stored, so a client that applies the event ends up with the
// same values the server has.
func TestSettingsEventCarriesTheStoredValues(t *testing.T) {
	srv := newTestServer(t)
	conn := connectClient(t, srv)

	body := bytes.NewBufferString(
		`{"cleanupEnabled":false,"cleanupIntervalDays":7,"writeId":"w2"}`,
	)
	req := httptest.NewRequest("PUT", "/settings", body)
	req.Header.Set("Content-Type", "application/json")
	rec := httptest.NewRecorder()
	srv.routes().ServeHTTP(rec, req)

	event := readEvent(t, conn)

	if event.Settings == nil {
		t.Fatal("the event carried no settings")
	}

	stored, err := srv.store.CleanupSettings()
	if err != nil {
		t.Fatalf("read settings: %v", err)
	}

	if event.Settings.CleanupEnabled != stored.CleanupEnabled {
		t.Errorf(
			"the event says enabled=%t, the server has %t",
			event.Settings.CleanupEnabled, stored.CleanupEnabled,
		)
	}
	if event.Settings.CleanupIntervalDays != stored.CleanupIntervalDays {
		t.Errorf(
			"the event says interval=%d, the server has %d",
			event.Settings.CleanupIntervalDays, stored.CleanupIntervalDays,
		)
	}
}

// TestSettingsResponseEchoesTheValues checks that the response to a write
// carries the stored values, so a client that only reads the response still
// ends up in agreement with the server.
func TestSettingsResponseEchoesTheValues(t *testing.T) {
	srv := newTestServer(t)

	body := bytes.NewBufferString(
		`{"cleanupEnabled":true,"cleanupIntervalDays":90,"writeId":"w3"}`,
	)
	req := httptest.NewRequest("PUT", "/settings", body)
	req.Header.Set("Content-Type", "application/json")
	rec := httptest.NewRecorder()
	srv.routes().ServeHTTP(rec, req)

	var response CleanupSettings
	if err := json.Unmarshal(rec.Body.Bytes(), &response); err != nil {
		t.Fatalf("unmarshal response: %v", err)
	}

	if !response.CleanupEnabled {
		t.Error("the response says cleanup is off")
	}
	if response.CleanupIntervalDays != 90 {
		t.Errorf("the response says interval %d, want 90", response.CleanupIntervalDays)
	}
}

// TestNoteWriteIdIsEchoed checks that a note write carries its id into the
// event, so the client that pushed it can recognise its own event.
func TestNoteWriteIdIsEchoed(t *testing.T) {
	srv := newTestServer(t)
	conn := connectClient(t, srv)

	body := bytes.NewBufferString(
		`{"id":"n1","ts":1700000000000,"body":"hi","writeId":"push-1"}`,
	)
	req := httptest.NewRequest("POST", "/notes", body)
	req.Header.Set("Content-Type", "application/json")
	rec := httptest.NewRecorder()
	srv.routes().ServeHTTP(rec, req)

	event := readEvent(t, conn)

	if event.WriteID != "push-1" {
		t.Errorf("writeId = %q, want %q", event.WriteID, "push-1")
	}
}

// TestSettingsWithoutAWriteIdStillWorks checks that a client that does not
// send an id - an older client - still works.
func TestSettingsWithoutAWriteIdStillWorks(t *testing.T) {
	srv := newTestServer(t)
	conn := connectClient(t, srv)

	body := bytes.NewBufferString(
		`{"cleanupEnabled":true,"cleanupIntervalDays":30}`,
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
	if event.Settings == nil || event.Settings.CleanupIntervalDays != 30 {
		t.Error("the event did not carry the settings")
	}
	if event.WriteID != "" {
		t.Errorf("writeId = %q, want empty", event.WriteID)
	}
}

// TestInvalidSettingsAreRejected checks that a bad interval is refused, so a
// broken client cannot store something the sweep would misbehave with.
func TestInvalidSettingsAreRejected(t *testing.T) {
	srv := newTestServer(t)

	body := bytes.NewBufferString(`{"cleanupEnabled":true,"cleanupIntervalDays":45}`)
	req := httptest.NewRequest("PUT", "/settings", body)
	req.Header.Set("Content-Type", "application/json")
	rec := httptest.NewRecorder()
	srv.routes().ServeHTTP(rec, req)

	if rec.Code != http.StatusBadRequest {
		t.Errorf("PUT /settings = %d, want 400", rec.Code)
	}
}
