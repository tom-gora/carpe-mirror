// carpe-server backend for the carpe journal
// stores notes in sqlite, exposes a small rest api
// websocket pushes change notifications to connected clients
// personal tool: one user, one device, no auth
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
	port := flag.String("port", envOr("PORT", "8080"), "listen port")
	dbPath := flag.String("db-file-name", envOr("DB_PATH", "notes.db"), "SQLite file")
	flag.Parse()
	debugEnabled = *debug

	store, err := OpenStore(*dbPath)
	if err != nil {
		log.Fatalf("carpe-server: %v", err)
	}
	defer store.Close()

	srv := &server{store: store, hub: newHub()}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	httpServer := &http.Server{
		Addr:              ":" + *port,
		Handler:           srv.routes(),
		ReadHeaderTimeout: 10 * time.Second,
	}

	// catch up on a cleanup that came due while the server was off
	srv.op.Lock()
	runStartupCleanup(store, time.Now())
	srv.op.Unlock()

	cleanupStop := make(chan struct{})
	defer close(cleanupStop)
	scheduleCleanup(srv, store, &srv.op, cleanupStop)

	go func() {
		log.Printf("carpe-server listening on :%s (db: %s)", *port, *dbPath)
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

	// hub owns the broadcast context, close after server stops
	// so an in-flight broadcast cant outlive the process
	srv.hub.close()
}
