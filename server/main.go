// carpe-server is the backend for the carpe interstitial journal.
//
// It stores notes in a SQLite file and exposes them over a small REST API,
// plus a WebSocket that tells connected clients when the notes have changed.
//
// It is a personal tool: one user, one device, no accounts, no auth.
package main

import (
	"context"
	"errors"
	"flag"
	"log"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"
)

func envOr(key, fallback string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return fallback
}

func main() {
	debug := flag.Bool("debug", false, "log detailed events (CRUD details, connections, sync)")
	flag.Parse()
	debugEnabled = *debug

	port := envOr("PORT", "8080")
	dbPath := envOr("DB_PATH", "notes.db")

	store, err := OpenStore(dbPath)
	if err != nil {
		log.Fatalf("carpe-server: %v", err)
	}
	defer store.Close()

	srv := &server{store: store, hub: newHub()}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	httpServer := &http.Server{
		Addr:              ":" + port,
		Handler:           srv.routes(),
		ReadHeaderTimeout: 10 * time.Second,
	}

	// Catch up on a cleanup that was due while the server was closed.
	srv.op.Lock()
	runStartupCleanup(store, time.Now())
	srv.op.Unlock()

	cleanupStop := make(chan struct{})
	defer close(cleanupStop)
	scheduleCleanup(srv, store, &srv.op, cleanupStop)

	go func() {
		log.Printf("carpe-server listening on :%s (db: %s)", port, dbPath)
		logDebug("debug logging enabled")
		if err := httpServer.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			log.Fatalf("carpe-server: %v", err)
		}
	}()

	<-ctx.Done()
	log.Println("carpe-server: shutting down")

	shutdownCtx, cancel := context.WithTimeout(context.Background(), shutdownTimeout)
	defer cancel()
	if err := httpServer.Shutdown(shutdownCtx); err != nil {
		log.Printf("carpe-server: shutdown: %v", err)
	}

	// The hub owns the context its broadcasts use, so it has to be closed
	// after the server stops serving — otherwise a broadcast in flight would
	// write on a context that outlives the process.
	srv.hub.close()
}
