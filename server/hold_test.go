package main

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
)

// TestHoldKeepsTheServerFromSweeping checks that the hold stops a sweep.
//
// The seeding script writes a long history through the API. A sweep landing
// in the middle of that would delete the notes as they go in.
func TestHoldKeepsTheServerFromSweeping(t *testing.T) {
	srv := newTestServer(t)

	now := time.Now()
	if srv.sweepsAreHeld(now) {
		t.Error("a fresh server reported a hold")
	}

	srv.holdSweeps(now, 5*time.Minute)

	if !srv.sweepsAreHeld(now) {
		t.Error("the hold was not recorded")
	}
	if !srv.sweepsAreHeld(now.Add(4 * time.Minute)) {
		t.Error("the hold ended early")
	}
	if srv.sweepsAreHeld(now.Add(6 * time.Minute)) {
		t.Error("the hold lasted too long")
	}

	// Releasing it lets the sweep through again.
	srv.releaseSweeps()
	if srv.sweepsAreHeld(now) {
		t.Error("the hold was not released")
	}
}

// TestHoldEndpoint checks the endpoint the seeding script uses.
func TestHoldEndpoint(t *testing.T) {
	srv := newTestServer(t)

	body := bytes.NewBufferString(`{"seconds":300}`)
	req := httptest.NewRequest("POST", "/cleanup/hold", body)
	req.Header.Set("Content-Type", "application/json")
	rec := httptest.NewRecorder()
	srv.routes().ServeHTTP(rec, req)

	if rec.Code != http.StatusOK {
		t.Fatalf("POST /cleanup/hold = %d, want 200", rec.Code)
	}

	var response struct {
		Held bool `json:"held"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &response); err != nil {
		t.Fatalf("unmarshal response: %v", err)
	}
	if !response.Held {
		t.Error("the response did not say the sweeps are held")
	}

	if !srv.sweepsAreHeld(time.Now()) {
		t.Error("the hold was not recorded")
	}

	// A hold of zero releases it.
	body = bytes.NewBufferString(`{"seconds":0}`)
	req = httptest.NewRequest("POST", "/cleanup/hold", body)
	req.Header.Set("Content-Type", "application/json")
	rec = httptest.NewRecorder()
	srv.routes().ServeHTTP(rec, req)

	if rec.Code != http.StatusOK {
		t.Fatalf("POST /cleanup/hold = %d, want 200", rec.Code)
	}
	if srv.sweepsAreHeld(time.Now()) {
		t.Error("the hold was not released")
	}
}

// TestHoldDoesNotTouchTheSettings is the important one: the seed must not
// change the cleanup settings, because those are the setting the user is
// testing.
func TestHoldDoesNotTouchTheSettings(t *testing.T) {
	srv := newTestServer(t)

	settings := CleanupSettings{CleanupEnabled: true, CleanupIntervalDays: 90}
	if err := srv.store.SaveCleanupSettings(settings); err != nil {
		t.Fatalf("save settings: %v", err)
	}

	body := bytes.NewBufferString(`{"seconds":300}`)
	req := httptest.NewRequest("POST", "/cleanup/hold", body)
	req.Header.Set("Content-Type", "application/json")
	rec := httptest.NewRecorder()
	srv.routes().ServeHTTP(rec, req)

	stored, err := srv.store.CleanupSettings()
	if err != nil {
		t.Fatalf("read settings: %v", err)
	}

	if stored.CleanupEnabled != settings.CleanupEnabled {
		t.Errorf("the hold changed cleanupEnabled to %t", stored.CleanupEnabled)
	}
	if stored.CleanupIntervalDays != settings.CleanupIntervalDays {
		t.Errorf(
			"the hold changed cleanupIntervalDays to %d",
			stored.CleanupIntervalDays,
		)
	}
}
