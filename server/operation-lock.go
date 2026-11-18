package main

import "sync"

// operationLock serializes cleanup and note database work on this server.
type operationLock struct {
	mu sync.Mutex
}

func (l *operationLock) Lock() {
	l.mu.Lock()
}

func (l *operationLock) Unlock() {
	l.mu.Unlock()
}
