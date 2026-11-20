package main

import (
	"context"
	"log"
	"sync"

	"github.com/coder/websocket"
)

// Event is the message the server pushes to connected clients.
//
// The type says what changed, and the payload says what it changed to. A
// client that receives a settings event can apply it without fetching
// anything, which is what makes the push reliable: the message carries the
// data rather than pointing at it.
type Event struct {
	Type string `json:"type"`

	// Settings carries the new shared cleanup configuration. It is set only
	// on a settings_changed event.
	Settings *CleanupSettings `json:"settings,omitempty"`

	// WriteID identifies the write that caused the event. The client that
	// made the write recognises the event by this id and does not react to
	// its own change.
	WriteID string `json:"writeId,omitempty"`
}

// EventDataChanged tells a client that the notes on the server have changed
// and it should re-fetch them. The client then does a normal GET.
const EventDataChanged = "data_changed"

// EventSettingsChanged tells a client that the shared cleanup configuration
// has changed. The new values travel with the event, so the client applies
// them straight away — no fetch, and no note sync.
//
// Settings have their own event rather than sharing the notes one, because
// the two need different reactions. A notes change means "re-fetch the
// notes". A settings change means "apply these values", and nothing else. If
// they shared a signal, a settings change would drag the whole note path
// along with it — and a note sync runs the cleanup, so touching the settings
// slider could delete notes.
const EventSettingsChanged = "settings_changed"

// hub keeps the set of connected WebSocket clients and broadcasts events to
// all of them.
type hub struct {
	mu      sync.Mutex
	clients map[*websocket.Conn]context.CancelFunc

	// ctx is the context every broadcast uses. It belongs to the hub, not to
	// any request: a request context is cancelled when its handler returns,
	// and a write on a cancelled context fails — which the server would then
	// read as "this client is gone" and drop it.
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

// close shuts the hub down and disconnects every client.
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
// The context is the hub's own, so a broadcast is not tied to the lifetime of
// whichever request happened to trigger it.
//
// A client that cannot be written to is dropped — it is almost certainly
// gone, and there is nothing useful to do about it here. The client's own
// reconnect logic will bring it back.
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
