package main

import "log"

// set from --debug flag, off = one line per request, on = also logs event details
var debugEnabled bool

// logs an event only when debug logging is on
func logDebug(format string, args ...any) {
	if !debugEnabled {
		return
	}
	log.Printf("debug: "+format, args...)
}
