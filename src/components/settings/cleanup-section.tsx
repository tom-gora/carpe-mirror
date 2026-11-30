// SRC:
// https://docs.expo.dev/versions/latest/sdk/ui/jetpack-compose/switch/
// https://docs.expo.dev/versions/latest/sdk/ui/jetpack-compose/slider/#slider-with-steps
//
// This basically is hacking away around dfault slider implementation so it can be modified even if feature is off
//   and only optimistically update the ui, also appear disabled through custom color palette, as an effect
// only store selected value in state but ONLY ACTUALLY call the write to DB logic if feature main switch is on

import { Host, Slider, Switch } from "@expo/ui/jetpack-compose";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { StyleSheet, View } from "react-native";

import { ThemedText } from "@/components/themed-text";
import { useThemeContext } from "@/components/theme-provider";
import { useSync } from "@/components/sync-provider";
import { Spacing } from "@/constants/theme";
// simple logger for all custom logic without filtering logcat
import { debug } from "@/log/debug";
import { putSettings } from "@/remote/api";
import {
  CLEANUP_INTERVALS,
  DEFAULT_CLEANUP_SETTINGS,
  getCleanupSettings,
  setCleanupSettings,
  type CleanupSettings,
} from "@/remote/synced-settings";
import { useTheme } from "@/hooks/use-theme";

import { activeSliderColors, inactiveSliderColors } from "./slider-colors";

// strings to display to map for slider indexes
const LABELS: Record<number, string> = {
  1: "1 day",
  7: "7 days",
  30: "30 days",
  90: "90 days",
  180: "180 days",
  365: "365 days",
};

// debounce time 1s
const COMMIT_DEBOUNCE_MS = 1000;

export function CleanupSection() {
  const { scheme } = useThemeContext();
  const colors = useTheme();
  const { onSettingsChanged } = useSync();
  const [settings, setSettings] = useState<CleanupSettings>(
    // off by default and index 2 from hardcoded options array, 30 days
    DEFAULT_CLEANUP_SETTINGS,
  );

  // slider value, just in memory while cleanup is off (no db write called),
  // default inxex 2 - 30 days
  const [sliderValue, setSliderValue] = useState(2);

  // timeouts typed and stored via hooks as ref so they persist
  const debounceDelayedCommitTimer = useRef<ReturnType<
    typeof setTimeout
  > | null>(null);

  // boolean guarding just in case when user IS interacting so remote settings updates cannot conflict
  // with local slider tiwddling (toggled inside onValueChange and onValueChangeFinished callbacks
  const isModifyingRef = useRef(false);

  // PRECAUTION
  // only call updating code when component exists, if got torn down
  // ie view changed > hook never called > calncelled never flipped back ot true
  // > results of async db query come, but.then callback sees cancelled truethy and bails
  useEffect(() => {
    let cancelled = false;
    void getCleanupSettings().then((stored) => {
      if (cancelled) return;
      // if fetched local settings then set in memory state via hook
      setSettings(stored);
      // compare against hardcoded provided states array and set
      const index = CLEANUP_INTERVALS.findIndex(
        (days) => days === stored.cleanupIntervalDays,
      );
      if (index >= 0) setSliderValue(index);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // NOTE: all custom functions to call here in place of natural slider component behaviors
  // persisted through the useCallback hook

  //  slider only updates when user isnt interacting
  // as the name implies simple optimistic UI uopdate. set new values in state
  // render new values and that is it
  // sync with server will later call storeToDB()
  // NOTE: this guards agains a new value arriving from a remote signal (uses onSettingsChanged
  // coming from the sync engine) locally storing to db is called on local events right away
  // on toggle, slide etc
  const applySettingsInMemoryOnlyUntilSyncEvent = useCallback(
    (next: CleanupSettings) => {
      setSettings(next);

      if (isModifyingRef.current) {
        debug("settings", "remote change arrived, kept the local draft");
        return;
      }

      // compare against hardcoded provided states array and set
      const index = CLEANUP_INTERVALS.findIndex(
        (days) => days === next.cleanupIntervalDays,
      );
      if (index >= 0) setSliderValue(index);
    },
    [],
  );

  // observe the onSettingsChanged handler to reactively cause the above optimistic ui update
  useEffect(
    () =>
      onSettingsChanged((next) => {
        applySettingsInMemoryOnlyUntilSyncEvent(next);
      }),
    [applySettingsInMemoryOnlyUntilSyncEvent, onSettingsChanged],
  );

  // just retun a cleanup. say if we navigate away and component is gone we do not
  // want delayed debounced effects called on already torn down component. just clear stale timer
  useEffect(() => {
    return () => {
      // return a cleanup func for the debounce mechanism
      if (debounceDelayedCommitTimer.current)
        clearTimeout(
          debounceDelayedCommitTimer.current as ReturnType<typeof setTimeout>,
        );
    };
  }, []);

  // the slider derived value ?? default as fallback if first run and there is notjing from DB
  const interval = CLEANUP_INTERVALS[sliderValue] ?? CLEANUP_INTERVALS[2];
  // and map to label to show in UI
  const intervalLabel = LABELS[interval];

  // actual save (again to state just in case AND the db asynchronously)
  const storeToDB = useCallback(async (next: CleanupSettings) => {
    debug("settings", "saving", {
      cleanupEnabled: next.cleanupEnabled,
      cleanupIntervalDays: next.cleanupIntervalDays,
    });
    setSettings(next);
    await setCleanupSettings(next);
    const stored = await putSettings(next);
    if (stored) {
      setSettings(stored);
      await setCleanupSettings(stored);
    } else {
      debug("settings", "server unreachable, kept local value");
    }
  }, []);

  // debounce > clear timeout so they don't stack and we fire just one callback after debounce time
  // not many if user decided to go berserk on the slider
  // called on each interaction (onSlide calls this) so each interaction keeps resetting the  debounce
  // timeout over and over again until the user calms down stops sliding then after a second we clear and save
  const scheduleDebouncedSaveToDB = useCallback(
    (days: number) => {
      if (debounceDelayedCommitTimer.current)
        clearTimeout(
          debounceDelayedCommitTimer.current as ReturnType<typeof setTimeout>,
        );
      debounceDelayedCommitTimer.current = setTimeout(() => {
        debounceDelayedCommitTimer.current = null;
        void storeToDB({ ...settings, cleanupIntervalDays: days }); // spread to modify days value
      }, COMMIT_DEBOUNCE_MS);
    },
    [storeToDB, settings],
  );

  // prop handler for switch component
  const onToggle = useCallback(
    (enabled: boolean) => {
      // toggle removes a pending slider commit timeout
      // and writes everything right away
      if (debounceDelayedCommitTimer.current) {
        clearTimeout(
          debounceDelayedCommitTimer.current as ReturnType<typeof setTimeout>,
        );
        debounceDelayedCommitTimer.current = null;
      }

      // is using master toggle no scheduling, no hacking a slider, just store relevant
      // updates to local db

      // if switch state passed false save only this value
      if (!enabled) {
        void storeToDB({ ...settings, cleanupEnabled: false }); // spread to modify enabled value
        return;
      }

      // else store both the change and new value
      // spread to modify both settings keys
      void storeToDB({
        ...settings,
        cleanupEnabled: true,
        cleanupIntervalDays: interval,
      });
    },
    [interval, storeToDB, settings],
  );

  // prop handler for slider component
  const onSlide = useCallback(
    (raw: number) => {
      // native slider reports a float so guard by rounding
      const next = Math.round(raw);
      // find it in predefined array and bail on a value failure just in case
      const days = CLEANUP_INTERVALS[next];
      if (!days) return;
      // else store it in memory as ref and update view
      setSliderValue(next);
      // and set bool signalling there is interaction going on
      isModifyingRef.current = true;
      // if switch is off only  we end up with just in memory state update
      // reflected in ui (position of slider) but not calling any writes
      // bails with early return
      if (!settings.cleanupEnabled) return;
      // else call a debounced write wrapper
      scheduleDebouncedSaveToDB(days);
    },
    [scheduleDebouncedSaveToDB, settings.cleanupEnabled],
  );

  // another prop handler for switch component
  const onSlideFinished = useCallback(() => {
    isModifyingRef.current = false;

    // on slideFinished store right away (by clearing the rebounce timeout)
    if (debounceDelayedCommitTimer.current && settings.cleanupEnabled) {
      clearTimeout(
        debounceDelayedCommitTimer.current as ReturnType<typeof setTimeout>,
      );
      debounceDelayedCommitTimer.current = null;
      void storeToDB({ ...settings, cleanupIntervalDays: interval }); // spread to modify days value
    }
  }, [sliderValue, interval, storeToDB, settings]);

  // slider api allows passing custom colors as "colors" prop.
  // setting them conditionally based on whether slider is enabled
  const sliderColors = useMemo(
    () =>
      settings.cleanupEnabled
        ? activeSliderColors(colors)
        : inactiveSliderColors(colors),
    [colors, settings.cleanupEnabled],
  );

  return (
    <View style={styles.container}>
      <View style={styles.row}>
        <View style={styles.rowText}>
          <ThemedText style={styles.rowTitle}>Enable daily clean</ThemedText>
        </View>

        <View style={styles.switchHost}>
          <Host
            colorScheme={scheme}
            matchContents
            style={styles.switchHostInner}
          >
            <Switch
              value={settings.cleanupEnabled}
              onCheckedChange={onToggle}
            />
          </Host>
        </View>
      </View>

      <View style={styles.sliderBlock}>
        <ThemedText style={styles.sliderLabel}>
          Clear notes older than {intervalLabel}
        </ThemedText>

        <View style={styles.sliderHost}>
          <Host colorScheme={scheme} style={styles.sliderHostInner}>
            <Slider
              value={sliderValue}
              onValueChange={onSlide}
              onValueChangeFinished={onSlideFinished}
              min={0}
              max={CLEANUP_INTERVALS.length - 1}
              // steps counts intervals not positions, 6 positions span 5 intervals
              steps={CLEANUP_INTERVALS.length - 2}
              colors={sliderColors}
            />
          </Host>
        </View>
      </View>

      <ThemedText themeColor="textSecondary" style={styles.advice}>
        {settings.cleanupEnabled
          ? "Notes older than this will be permanently deleted at midnight"
          : "Consider periodically cleaning old notes to prevent accumulating of data"}
      </ThemedText>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    gap: Spacing.two,
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: Spacing.three,
  },
  rowText: {
    flex: 1,
    gap: Spacing.one,
  },
  rowTitle: {
    fontWeight: "500",
  },
  switchHost: {
    width: 56,
    height: 48,
  },
  switchHostInner: {
    flex: 1,
  },
  sliderBlock: {
    gap: Spacing.two,
  },
  sliderLabel: {
    fontWeight: "600",
  },
  sliderHost: {
    width: "100%",
    height: 48,
  },
  sliderHostInner: {
    width: "100%",
    height: 48,
  },
  advice: {
    fontSize: 13,
    lineHeight: 18,
  },
});
