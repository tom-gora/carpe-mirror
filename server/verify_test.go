package main

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
)

// verify posts a candidate URL to the verification endpoint.
func verify(t *testing.T, srv *server, candidate string) *httptest.ResponseRecorder {
	t.Helper()

	body := bytes.NewBufferString(`{"url":"` + candidate + `"}`)
	req := httptest.NewRequest("POST", "/verify-connection", body)
	req.Header.Set("Content-Type", "application/json")
	rec := httptest.NewRecorder()
	srv.routes().ServeHTTP(rec, req)
	return rec
}

// TestVerifyConnectionAcceptsAReachableServer checks that a candidate that
// answers /health is accepted.
func TestVerifyConnectionAcceptsAReachableServer(t *testing.T) {
	srv := newTestServer(t)

	// A candidate that speaks the carpe protocol.
	candidate := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/health" {
			w.WriteHeader(http.StatusNotFound)
			return
		}
		writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
	}))
	defer candidate.Close()

	rec := verify(t, srv, candidate.URL)
	if rec.Code != http.StatusOK {
		t.Fatalf("verify = %d, want 200 (body %s)", rec.Code, rec.Body.String())
	}

	var response struct {
		OK bool `json:"ok"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &response); err != nil {
		t.Fatalf("unmarshal: %v", err)
	}
	if !response.OK {
		t.Errorf("ok = false, want true")
	}
}

// TestVerifyConnectionRejectsAnUnreachableServer checks that a candidate
// nobody is listening on is refused.
func TestVerifyConnectionRejectsAnUnreachableServer(t *testing.T) {
	srv := newTestServer(t)

	// A port nothing is listening on.
	closed := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {}))
	url := closed.URL
	closed.Close()

	rec := verify(t, srv, url)
	if rec.Code != http.StatusBadGateway {
		t.Fatalf("verify = %d, want 502 (body %s)", rec.Code, rec.Body.String())
	}
}

// TestVerifyConnectionRejectsANonCarpeServer checks that a URL answering
// HTTP but not the carpe protocol is refused.
func TestVerifyConnectionRejectsANonCarpeServer(t *testing.T) {
	srv := newTestServer(t)

	candidate := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusTeapot)
	}))
	defer candidate.Close()

	rec := verify(t, srv, candidate.URL)
	if rec.Code != http.StatusBadGateway {
		t.Fatalf("verify = %d, want 502 (body %s)", rec.Code, rec.Body.String())
	}
}

// TestVerifyConnectionRejectsABadURL checks that garbage is refused before
// any network call is attempted.
func TestVerifyConnectionRejectsABadURL(t *testing.T) {
	srv := newTestServer(t)

	for _, candidate := range []string{"", "not-a-url", "ftp://example.com", "http://"} {
		rec := verify(t, srv, candidate)
		if rec.Code != http.StatusBadRequest {
			t.Errorf("verify(%q) = %d, want 400", candidate, rec.Code)
		}
	}
}
