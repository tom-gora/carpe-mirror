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

	// counts changes to notes
	settingNotesRevision = "notes.revision"
)

// keeps the number tidy, int64 wouldnt overflow but nicer to cycle it
const revisionResetCeiling = 1_000_000

const (
	defaultCleanupIntervalDays = 30
	cleanupSettleDelay         = 500 * time.Millisecond

	// how long a sweep waits after shared settings were written
	// sweep and settings write can race: sweep reads interval at the moment it runs
	// if it lands first it uses the OLD interval and user who just raised it would lose notes anyway
	cleanupSettingsGrace = 2 * time.Minute
)

// growing time offse for attempts, mirrors the client cleanup logic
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

// name of the machine's current timezone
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

// run one daily cleanup pass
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

	// zone mismatch: old record is not comparable to today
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

	log.Printf(
		"cleanup: marked %d note(s), removed %d note(s) (interval %dd, enabled %t)",
		marked, removed, settings.CleanupIntervalDays, settings.CleanupEnabled,
	)

	// tick revision only when sweep actually changed something
	// check runs every 5 minutes, ticking on every check would make clients pull whole history for nothing
	if marked > 0 || removed > 0 {
		if _, err := store.BumpRevision(); err != nil {
			log.Printf("cleanup: bump revision: %v", err)
		}
	}

	return true
}

// check is cheap (two settings rows), short interval catches missed midnight,
// suspended process or changed timezone within minutes rather than at next boot
const cleanupCheckInterval = 5 * time.Minute

// checks periodically for a due cleanup pass
// pass due shortly after settings write waits for grace window so it uses the new interval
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

// catches up on a sweep that was due while the server was off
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
