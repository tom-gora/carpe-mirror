package main

import "sync"

// serializes cleanup and note db work on this server
type operationLock struct {
	mu sync.Mutex
}

func (l *operationLock) Lock() {
	l.mu.Lock()
}

func (l *operationLock) Unlock() {
	l.mu.Unlock()
}
