package main

import (
	"encoding/json"
	"fmt"
	"log"
	"strconv"
	"time"
)

const (
	settingCleanupEnabled  = "cleanup.enabled"
	settingCleanupInterval = "cleanup.intervalDays"
	settingCleanupLastRun  = "cleanup.lastRunDate"
	settingCleanupLastZone = "cleanup.lastRunZone"

	// settingNotesRevision counts the structural changes to the notes.
	settingNotesRevision = "notes.revision"
)

// revisionResetCeiling is where the notes revision starts over.
//
// It is far above anything real. The point is to keep the number tidy
// rather than to prevent an overflow, which an int64 would take longer than
// the life of the universe to reach.
const revisionResetCeiling = 1_000_000

const (
	defaultCleanupIntervalDays = 30
	cleanupSettleDelay         = 500 * time.Millisecond

	// cleanupSettingsGrace is how long a sweep waits after the shared
	// settings were written.
	//
	// A sweep and a settings write can otherwise race. The sweep reads the
	// interval that is stored at the moment it runs, so if the sweep lands
	// first it uses the OLD interval — and if the user had just raised the
	// interval to keep more notes, the sweep deletes notes the new setting
	// would have kept.
	//
	// Waiting a moment after a settings write makes the new value the one
	// the sweep uses. The delay is short enough that the sweep still happens
	// on the day it is due.
	cleanupSettingsGrace = 2 * time.Minute
)

var validCleanupIntervals = map[int]bool{
	1:   true,
	7:   true,
	30:  true,
	90:  true,
	180: true,
	365: true,
}

type CleanupSettings struct {
	CleanupEnabled      bool `json:"cleanupEnabled"`
	CleanupIntervalDays int  `json:"cleanupIntervalDays"`
}

func defaultCleanupSettings() CleanupSettings {
	return CleanupSettings{
		CleanupEnabled:      false,
		CleanupIntervalDays: defaultCleanupIntervalDays,
	}
}

func (s *Store) CleanupSettings() (CleanupSettings, error) {
	settings := defaultCleanupSettings()

	enabled, err := s.GetSetting(settingCleanupEnabled)
	if err != nil {
		return settings, err
	}
	interval, err := s.GetSetting(settingCleanupInterval)
	if err != nil {
		return settings, err
	}

	settings.CleanupEnabled = enabled == "true"
	if days, err := strconv.Atoi(interval); err == nil && validCleanupIntervals[days] {
		settings.CleanupIntervalDays = days
	}
	return settings, nil
}

func (s *Store) SaveCleanupSettings(settings CleanupSettings) error {
	if err := s.SetSetting(settingCleanupEnabled, strconv.FormatBool(settings.CleanupEnabled)); err != nil {
		return err
	}
	return s.SetSetting(
		settingCleanupInterval,
		strconv.Itoa(settings.CleanupIntervalDays),
	)
}

func localDate(now time.Time) string {
	return now.Local().Format("2006-01-02")
}

// localZone is the name of the machine's current timezone.
func localZone(now time.Time) string {
	name, _ := now.Local().Zone()
	return name
}

func localMidnight(now time.Time, daysAgo int) int64 {
	local := now.Local()
	return time.Date(
		local.Year(),
		local.Month(),
		local.Day()-daysAgo,
		0,
		0,
		0,
		0,
		local.Location(),
	).UnixMilli()
}

// runCleanup performs one daily cleanup pass.
//
// The sweep always uses the interval stored at the moment it runs, and that
// interval is named in the log line, so a deletion is never a mystery.
func runCleanup(store *Store, now time.Time) bool {
	settings, err := store.CleanupSettings()
	if err != nil {
		log.Printf("cleanup: read settings: %v", err)
		return false
	}

	today := localDate(now)
	zone := localZone(now)

	lastRun, err := store.GetSetting(settingCleanupLastRun)
	if err != nil {
		log.Printf("cleanup: read progress: %v", err)
		return false
	}
	lastZone, err := store.GetSetting(settingCleanupLastZone)
	if err != nil {
		log.Printf("cleanup: read progress: %v", err)
		return false
	}

	// The recorded day only means something in the zone it was recorded in.
	// If the machine moved to another zone, its idea of "today" changed and
	// the old record cannot be compared.
	//
	// Under --debug the recorded day is ignored entirely, so a run is never
	// blocked by residue from clock juggling during manual testing.
	if !debugEnabled && lastRun == today && lastZone == zone {
		logDebug("cleanup: not due (last run %s in %s)", lastRun, lastZone)
		return false
	}

	marked := int64(0)
	if settings.CleanupEnabled {
		marked, err = store.MarkNotesOlderThan(
			localMidnight(now, settings.CleanupIntervalDays),
			now.UnixMilli(),
		)
		if err != nil {
			log.Printf("cleanup: mark notes: %v", err)
			return false
		}
	}

	removed, err := store.DeleteMarkedBefore(localMidnight(now, 1))
	if err != nil {
		log.Printf("cleanup: remove notes: %v", err)
		return false
	}

	if err := store.SetSetting(settingCleanupLastRun, today); err != nil {
		log.Printf("cleanup: save progress: %v", err)
		return false
	}
	if err := store.SetSetting(settingCleanupLastZone, zone); err != nil {
		log.Printf("cleanup: save progress: %v", err)
		return false
	}

	// The interval is named, so it is always clear which setting caused the
	// sweep. An interval of zero means cleanup was off and only the removal
	// of the previous day's batch happened.
	log.Printf(
		"cleanup: marked %d note(s), removed %d note(s) (interval %dd, enabled %t)",
		marked, removed, settings.CleanupIntervalDays, settings.CleanupEnabled,
	)

	// The sweep removed days, so the other clients have to hear about it.
	//
	// This is ticked only when the sweep actually ran, not on every check.
	// The check happens every five minutes; ticking there would make the
	// clients pull their whole history several times a day for nothing.
	if marked > 0 || removed > 0 {
		if _, err := store.BumpRevision(); err != nil {
			log.Printf("cleanup: bump revision: %v", err)
		}
	}

	return true
}

// cleanupCheckInterval is how often the server checks whether cleanup is due.
//
// The check is cheap — it reads two settings rows and compares them. A short
// interval means the server notices a missed midnight, a suspended process, or
// a changed timezone within minutes instead of at the next boot.
const cleanupCheckInterval = 5 * time.Minute

// scheduleCleanup checks periodically for a due cleanup pass.
//
// A pass that is due shortly after the settings were written waits for the
// grace window to pass, so it uses the new interval rather than the one it is
// replacing.
func scheduleCleanup(srv *server, store *Store, lock *operationLock, stop <-chan struct{}) {
	go func() {
		ticker := time.NewTicker(cleanupCheckInterval)
		defer ticker.Stop()

		for {
			select {
			case <-stop:
				return
			case now := <-ticker.C:
				if srv.sweepsAreHeld(now) {
					log.Printf("cleanup: holding, sweeps are paused")
					continue
				}

				if srv.settingsJustWritten(now) {
					log.Printf("cleanup: deferring, settings were just written")
					continue
				}

				lock.Lock()
				if runCleanup(store, now) {
					time.Sleep(cleanupSettleDelay)
				}
				lock.Unlock()
			}
		}
	}()
}

// runStartupCleanup catches up after a server was closed over midnight.
func runStartupCleanup(store *Store, now time.Time) {
	if !runCleanup(store, now) {
		return
	}
	time.Sleep(cleanupSettleDelay)
}
func parseCleanupSettings(body []byte) (CleanupSettings, error) {
	settings := CleanupSettings{}
	if err := json.Unmarshal(body, &settings); err != nil {
		return settings, err
	}
	if !validCleanupIntervals[settings.CleanupIntervalDays] {
		return settings, fmt.Errorf("cleanupIntervalDays must be one of 1, 7, 30, 90, 180, 365")
	}
	return settings, nil
}
