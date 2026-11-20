package main

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strconv"
	"testing"
	"time"
)

// TestRevisionBumpsOnStructuralChanges checks that the revision counts the
// changes that can alter a client's day list.
//
// A day can only appear or disappear because a note was inserted, a note was
// deleted, or the cleanup ran. Everything else leaves the day list alone, so
// everything else must leave the revision alone too.
func TestRevisionBumpsOnStructuralChanges(t *testing.T) {
	srv := newTestServer(t)

	before, err := srv.store.CurrentRevision()
	if err != nil {
		t.Fatalf("current revision: %v", err)
	}
	if before != 0 {
		t.Errorf("a fresh server's revision = %d, want 0", before)
	}

	// An insert bumps it.
	postNote(t, srv, "n1", time.Now())
	after, err := srv.store.CurrentRevision()
	if err != nil {
		t.Fatalf("current revision: %v", err)
	}
	if after != before+1 {
		t.Errorf("after an insert the revision = %d, want %d", after, before+1)
	}

	// A delete bumps it.
	before = after
	deleteNote(t, srv, "n1")
	after, err = srv.store.CurrentRevision()
	if err != nil {
		t.Fatalf("current revision: %v", err)
	}
	if after != before+1 {
		t.Errorf("after a delete the revision = %d, want %d", after, before+1)
	}
}

// TestRevisionIsReported checks that the client can learn the revision from
// the responses it already makes.
func TestRevisionIsReported(t *testing.T) {
	srv := newTestServer(t)

	// The notes response carries it.
	req := httptest.NewRequest("GET", "/notes", nil)
	req.URL.RawQuery = "from=0&to=9999999999999"
	rec := httptest.NewRecorder()
	srv.routes().ServeHTTP(rec, req)

	var list struct {
		Notes    []Note `json:"notes"`
		Revision int64  `json:"revision"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &list); err != nil {
		t.Fatalf("unmarshal: %v", err)
	}
	if list.Revision != 0 {
		t.Errorf("the revision on a fresh server = %d, want 0", list.Revision)
	}

	// The write response carries it too, so a client that made the write can
	// record it and not pull its whole history for nothing.
	revision := postNote(t, srv, "n1", time.Now())

	req = httptest.NewRequest("GET", "/notes", nil)
	req.URL.RawQuery = "from=0&to=9999999999999"
	rec = httptest.NewRecorder()
	srv.routes().ServeHTTP(rec, req)

	if err := json.Unmarshal(rec.Body.Bytes(), &list); err != nil {
		t.Fatalf("unmarshal: %v", err)
	}
	if list.Revision != revision {
		t.Errorf("the revision in the response = %d, want %d", list.Revision, revision)
	}
}

// TestRevisionSurvivesTheCleanup checks that the cleanup bumps the revision.
//
// The cleanup removes days, so the other clients have to hear about it.
func TestRevisionSurvivesTheCleanup(t *testing.T) {
	srv := newTestServer(t)

	old := time.Now().Add(-400 * 24 * time.Hour)
	postNote(t, srv, "old", old)

	before, err := srv.store.CurrentRevision()
	if err != nil {
		t.Fatalf("current revision: %v", err)
	}

	// Make the cleanup due and let it sweep.
	if err := srv.store.SetSetting(settingCleanupLastRun, "2000-01-01"); err != nil {
		t.Fatalf("set last run: %v", err)
	}
	if err := srv.store.SaveCleanupSettings(CleanupSettings{
		CleanupEnabled:      true,
		CleanupIntervalDays: 30,
	}); err != nil {
		t.Fatalf("save settings: %v", err)
	}

	runCleanup(srv.store, time.Now())

	after, err := srv.store.CurrentRevision()
	if err != nil {
		t.Fatalf("current revision: %v", err)
	}
	if after <= before {
		t.Errorf("the cleanup did not bump the revision: %d -> %d", before, after)
	}
}

// postNote writes a note and returns the revision the server reported.
func postNote(t *testing.T, srv *server, id string, ts time.Time) int64 {
	t.Helper()

	body := bytes.NewBufferString(
		`{"id":"` + id + `","ts":` + strconv.FormatInt(ts.UnixMilli(), 10) + `,"body":"hello"}`,
	)
	req := httptest.NewRequest("POST", "/notes", body)
	req.Header.Set("Content-Type", "application/json")
	rec := httptest.NewRecorder()
	srv.routes().ServeHTTP(rec, req)

	if rec.Code != http.StatusOK {
		t.Fatalf("POST /notes = %d, want 200", rec.Code)
	}

	var response struct {
		Revision int64 `json:"revision"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &response); err != nil {
		t.Fatalf("unmarshal: %v", err)
	}
	return response.Revision
}

// deleteNote marks a note deleted.
func deleteNote(t *testing.T, srv *server, id string) {
	t.Helper()

	req := httptest.NewRequest("DELETE", "/notes/"+id, nil)
	rec := httptest.NewRecorder()
	srv.routes().ServeHTTP(rec, req)

	if rec.Code != http.StatusNoContent {
		t.Fatalf("DELETE /notes/%s = %d, want 204", id, rec.Code)
	}
}
