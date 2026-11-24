package main

import (
	"context"
	"log"
	"sync"

	"github.com/coder/websocket"
)

// message the server pushes to clients
// payload carries the data directly so a client can apply a settings event without fetching
type Event struct {
	Type string `json:"type"`

	// new shared cleanup config, set only on a settings_changed event
	Settings *CleanupSettings `json:"settings,omitempty"`

	// identifies the write that caused the event so the client that made it can ignore its own change
	WriteID string `json:"writeId,omitempty"`
}

// tells client notes changed, should re-fetch
const EventDataChanged = "data_changed"

// tells client shared cleanup config changed
// two events not one: notes change = re-fetch, settings change = apply these values only
// sharing one signal would drag the note path with it and a note sync runs cleanup
// so touching the slider could delete notes
const EventSettingsChanged = "settings_changed"

type hub struct {
	mu      sync.Mutex
	clients map[*websocket.Conn]context.CancelFunc

	// context every broadcast uses, belongs to hub not to any request
	// request context is cancelled when its handler returns and a write on cancelled context fails
	ctx    context.Context
	cancel context.CancelFunc
}

func newHub() *hub {
	ctx, cancel := context.WithCancel(context.Background())
	return &hub{
		clients: make(map[*websocket.Conn]context.CancelFunc),
		ctx:     ctx,
		cancel:  cancel,
	}
}

// shuts the hub down and disconnects every client
func (h *hub) close() {
	h.cancel()

	h.mu.Lock()
	conns := make([]*websocket.Conn, 0, len(h.clients))
	for conn := range h.clients {
		conns = append(conns, conn)
	}
	h.clients = make(map[*websocket.Conn]context.CancelFunc)
	h.mu.Unlock()

	for _, conn := range conns {
		conn.CloseNow()
	}
}

// registers a client connection
func (h *hub) add(conn *websocket.Conn, cancel context.CancelFunc) {
	h.mu.Lock()
	defer h.mu.Unlock()
	h.clients[conn] = cancel
}

// unregisters a client connection
func (h *hub) remove(conn *websocket.Conn) {
	h.mu.Lock()
	defer h.mu.Unlock()
	if cancel, ok := h.clients[conn]; ok {
		cancel()
		delete(h.clients, conn)
	}
}

// sends event to every connected client
// hub owns the context so broadcast isnt tied to any request's lifetime
// client that cant be written to is dropped, its own reconnect logic will bring it back
func (h *hub) broadcast(event Event) {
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
		if err := conn.Write(h.ctx, websocket.MessageText, mustJSON(event)); err != nil {
			log.Printf("events: dropping client: %v", err)
			h.remove(conn)
			conn.CloseNow()
		}
	}
}
