package main

import (
	"context"
	"log"
	"sync"

	"github.com/coder/websocket"
)

// Event is the message the server pushes to connected clients.
type Event struct {
	Type string `json:"type"`
}

// EventDataChanged tells a client that the notes on the server have changed
// and it should re-fetch them. The client then does a normal GET.
const EventDataChanged = "data_changed"

// hub keeps the set of connected WebSocket clients and broadcasts events to
// all of them.
type hub struct {
	mu      sync.Mutex
	clients map[*websocket.Conn]context.CancelFunc
}

func newHub() *hub {
	return &hub{clients: make(map[*websocket.Conn]context.CancelFunc)}
}

// add registers a client connection.
func (h *hub) add(conn *websocket.Conn, cancel context.CancelFunc) {
	h.mu.Lock()
	defer h.mu.Unlock()
	h.clients[conn] = cancel
}

// remove unregisters a client connection.
func (h *hub) remove(conn *websocket.Conn) {
	h.mu.Lock()
	defer h.mu.Unlock()
	if cancel, ok := h.clients[conn]; ok {
		cancel()
		delete(h.clients, conn)
	}
}

// broadcast sends the event to every connected client.
//
// A client that cannot be written to is dropped — it is almost certainly
// gone, and there is nothing useful to do about it here. The client's own
// reconnect logic will bring it back.
func (h *hub) broadcast(ctx context.Context, event Event) {
	h.mu.Lock()
	conns := make([]*websocket.Conn, 0, len(h.clients))
	for conn := range h.clients {
		conns = append(conns, conn)
	}
	h.mu.Unlock()

	if len(conns) > 0 {
		logDebug("broadcasting %s to %d client(s)", event.Type, len(conns))
	}

	for _, conn := range conns {
		if err := conn.Write(ctx, websocket.MessageText, mustJSON(event)); err != nil {
			log.Printf("events: dropping client: %v", err)
			h.remove(conn)
			conn.CloseNow()
		}
	}
}
