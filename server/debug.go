package main

import "log"

// debugEnabled is set from the command line (--debug). When it is off, the
// server logs only one line per request; when it is on, it also logs the
// details of what happened.
var debugEnabled bool

// logDebug logs an event only when debug logging is on.
func logDebug(format string, args ...any) {
	if !debugEnabled {
		return
	}
	log.Printf("debug: "+format, args...)
}
