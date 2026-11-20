import { Host, Slider, Switch } from "@expo/ui/jetpack-compose";
import { fillMaxWidth } from "@expo/ui/jetpack-compose/modifiers";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { StyleSheet, View } from "react-native";

import { ThemedText } from "@/components/themed-text";
import { useThemeContext } from "@/components/theme-provider";
import { useSync } from "@/components/sync-provider";
import { Spacing } from "@/constants/theme";
import { debug } from "@/data/debug";
import { putSettings } from "@/data/remote";
import {
  CLEANUP_INTERVALS,
  DEFAULT_CLEANUP_SETTINGS,
  getCleanupSettings,
  setCleanupSettings,
  type CleanupSettings,
} from "@/data/settings";
import { useTheme } from "@/hooks/use-theme";

import { activeSliderColors, inactiveSliderColors } from "./slider-colors";

const LABELS: Record<number, string> = {
  1: "1 day",
  7: "7 days",
  30: "30 days",
  90: "90 days",
  180: "180 days",
  365: "365 days",
};

/** Dragging across the range otherwise fires one write per position. */
const COMMIT_DEBOUNCE_MS = 1_000;

/**
 * Fallback for Compose's slider, which sometimes moves the thumb without
 * firing `onValueChange` on JS. Longer than the commit debounce so a normal
 * drag is handled by the debounce; this only catches the case where JS
 * never heard anything.
 */
const RECONCILE_AFTER_MS = 1_500;

export function CleanupSection() {
  const { scheme } = useThemeContext();
  const colors = useTheme();
  const { onSettingsChanged } = useSync();
  const [settings, setSettings] = useState<CleanupSettings>(
    DEFAULT_CLEANUP_SETTINGS,
  );

  /**
   * The interval the slider is showing.
   *
   * While cleanup is off this is a draft — moving the slider changes what
   * the user sees but writes nothing. While on it is the stored value.
   */
  const [draftStep, setDraftStep] = useState(2);

  const commitTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const reconcileTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  /**
   * The last raw value the native slider reported.
   *
   * Compose's `onValueChange` sometimes doesn't fire even though the thumb
   * moves. Tracking the raw value here, even when `onSlide` decides not to
   * act, gives the fallback timer and the lift handler a source of truth.
   */
  const lastTouchedRef = useRef<number | null>(null);

  /** Set while the user is choosing a range, so a remote change can't snap the slider. */
  const draftingRef = useRef(false);

  useEffect(() => {
    let cancelled = false;
    void getCleanupSettings().then((stored) => {
      if (cancelled) return;
      setSettings(stored);
      const index = CLEANUP_INTERVALS.findIndex(
        (days) => days === stored.cleanupIntervalDays,
      );
      if (index >= 0) setDraftStep(index);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  /** The stored value always follows a remote change; the slider only follows it when the user is not drafting. */
  const applySettings = useCallback((next: CleanupSettings) => {
    setSettings(next);

    if (draftingRef.current) {
      debug("settings", "remote change arrived, kept the local draft");
      return;
    }

    const index = CLEANUP_INTERVALS.findIndex(
      (days) => days === next.cleanupIntervalDays,
    );
    if (index >= 0) setDraftStep(index);
  }, []);

  useEffect(
    () =>
      onSettingsChanged((next) => {
        applySettings(next);
      }),
    [applySettings, onSettingsChanged],
  );

  useEffect(() => {
    return () => {
      if (commitTimer.current) clearTimeout(commitTimer.current);
      if (reconcileTimer.current) clearTimeout(reconcileTimer.current);
    };
  }, []);

  const interval = CLEANUP_INTERVALS[draftStep] ?? CLEANUP_INTERVALS[2];
  const intervalLabel = LABELS[interval];

  const save = useCallback(async (next: CleanupSettings) => {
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

  /** Writes the current draft after the user stops moving the slider. Only used while cleanup is on. */
  const scheduleCommit = useCallback(
    (days: number) => {
      if (commitTimer.current) clearTimeout(commitTimer.current);
      commitTimer.current = setTimeout(() => {
        commitTimer.current = null;
        void save({ ...settings, cleanupIntervalDays: days });
      }, COMMIT_DEBOUNCE_MS);
    },
    [save, settings],
  );

  const onToggle = useCallback(
    (enabled: boolean) => {
      // The toggle supersedes a pending slider commit: it writes the whole
      // setting, draft included.
      if (commitTimer.current) {
        clearTimeout(commitTimer.current);
        commitTimer.current = null;
      }

      if (!enabled) {
        void save({ ...settings, cleanupEnabled: false });
        return;
      }

      // Switching on commits the drafted interval along with the switch.
      void save({
        ...settings,
        cleanupEnabled: true,
        cleanupIntervalDays: interval,
      });
    },
    [interval, save, settings],
  );

  /**
   * Resets the fallback timer. If the slider's value diverges from what JS
   * recorded, adopt the touched value and commit.
   *
   * Workaround for Compose moving the thumb without firing `onValueChange`.
   */
  const scheduleReconcile = useCallback(() => {
    clearTimeout(reconcileTimer.current as ReturnType<typeof setTimeout> | null);
    const handle = setTimeout(() => {
      const touched = lastTouchedRef.current;
      if (touched === null) return;
      const next = Math.round(touched);
      const days = CLEANUP_INTERVALS[next];
      if (!days) return;
      if (next === draftStep) return;
      setDraftStep(next);
      // Only the enabled path commits — the disabled path is preview-only.
      if (settings.cleanupEnabled) {
        void save({ ...settings, cleanupIntervalDays: days });
      }
    }, RECONCILE_AFTER_MS);
    reconcileTimer.current = handle;
  }, [draftStep, save, settings]);

  const onSlide = useCallback(
    (raw: number) => {
      // Record the raw value first so the reconcile path sees it even if
      // the rest of this function decides not to act.
      lastTouchedRef.current = raw;

      // The native slider reports a float — even with discrete steps it can
      // arrive as 2.0000001 and index past the array.
      const next = Math.round(raw);
      const days = CLEANUP_INTERVALS[next];
      if (!days) return;
      setDraftStep(next);

      draftingRef.current = true;

      // Off = preview only; nothing is written until the toggle flips on.
      if (!settings.cleanupEnabled) return;

      scheduleCommit(days);
      scheduleReconcile();
    },
    [scheduleCommit, scheduleReconcile, settings.cleanupEnabled],
  );

  const onSlideFinished = useCallback(() => {
    draftingRef.current = false;

    // Compose sometimes moves the thumb without telling JS — adopt the last
    // touched value so the slider reflects what the user actually chose.
    const touched = lastTouchedRef.current;
    if (touched !== null) {
      const next = Math.round(touched);
      if (next !== draftStep && CLEANUP_INTERVALS[next]) {
        setDraftStep(next);
      }
    }

    // Commit now rather than making the user wait out the debounce.
    if (commitTimer.current && settings.cleanupEnabled) {
      clearTimeout(commitTimer.current);
      commitTimer.current = null;
      void save({ ...settings, cleanupIntervalDays: interval });
    }
  }, [draftStep, interval, save, settings]);

  /** Off-state colours with the slider still interactive (see slider-colors). */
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
              value={draftStep}
              onValueChange={onSlide}
              onValueChangeFinished={onSlideFinished}
              min={0}
              max={CLEANUP_INTERVALS.length - 1}
              /*
               * `steps` counts the intervals between the endpoints, not the
               * positions. Six positions therefore span five intervals. One
               * more would make the slider snap to seven positions, three of
               * which land between the intervals and index past the array.
               */
              steps={CLEANUP_INTERVALS.length - 2}
              colors={sliderColors}
              modifiers={[fillMaxWidth()]}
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
  rowSummary: {
    fontSize: 13,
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
