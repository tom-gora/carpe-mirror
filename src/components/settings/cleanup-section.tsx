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

/**
 * How long the slider must rest before the choice is written.
 *
 * Dragging across the range would otherwise fire one write per position. A
 * second of stillness means the value has settled and the user has stopped
 * fidgeting.
 */
const COMMIT_DEBOUNCE_MS = 1_000;

/**
 * How long to wait before checking whether the slider moved without JS
 * hearing about it.
 *
 * Compose's slider does not always deliver `onValueChange` to JS — the
 * visual thumb moves and the value never arrives. This is the window in
 * which that divergence is noticed and acted on. It is longer than the
 * commit debounce, so a normal drag is handled by the debounce and this is
 * only the fallback for the case where nothing arrived at all.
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
   * While cleanup is off this is a draft: moving the slider changes what the
   * user sees but writes nothing, so a range can be chosen before the thing
   * that acts on it is switched on. While cleanup is on it is the stored
   * value, and moving the slider commits it.
   */
  const [draftStep, setDraftStep] = useState(2);

  const commitTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  /**
   * The timer that reconciles the slider's position with what JS recorded.
   *
   * See `scheduleReconcile` for why this exists.
   */
  const reconcileTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  /**
   * The last raw value the native slider reported, regardless of what JS did
   * with it.
   *
   * Compose's `onValueChange` callback is supposed to fire on every slider
   * change, but in this version of @expo/ui it sometimes does not — the
   * visual thumb moves while JS receives nothing. Tracking the raw value
   * here, even when the rest of `onSlide` decides to do nothing with it,
   * gives us a source of truth for "what the user touched most recently".
   * The fallback timer and the lift handler both reconcile against this.
   */
  const lastTouchedRef = useRef<number | null>(null);

  /**
   * Whether the user is in the middle of choosing a range.
   *
   * While cleanup is off the slider is a preview, and the value on it is the
   * user's pending choice rather than the stored one. A change that arrives
   * from another client must not move the slider out from under their finger,
   * so the draft is left alone while it is being edited.
   */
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

  /**
   * Applies a change to the shared settings.
   *
   * The stored value always follows the change. The slider only follows it
   * when the user is not in the middle of choosing a range — otherwise the
   * slider would jump under their finger.
   */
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

  // The shared settings changed on the server, so this screen must follow.
  useEffect(
    () =>
      onSettingsChanged((next) => {
        applySettings(next);
      }),
    [applySettings, onSettingsChanged],
  );

  // A pending commit must not fire after the screen goes away.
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

  /**
   * Writes the current draft after the user stops moving the slider.
   *
   * Only used while cleanup is on. While it is off the draft is not written at
   * all — see `onToggle`.
   */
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
      // A pending commit is superseded by the toggle: the toggle writes the
      // whole setting, draft included.
      if (commitTimer.current) {
        clearTimeout(commitTimer.current);
        commitTimer.current = null;
      }

      if (!enabled) {
        // Switching off writes only the switch. The chosen interval stays
        // where the user left it, ready for next time.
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
   * This is the workaround for the case where Compose moves the thumb but
   * does not fire `onValueChange` on the JS side. The next timer fire
   * reconciles the divergence.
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
      // Record the raw value before anything else, so the reconcile path
      // sees it even if the rest of this function decides not to act.
      lastTouchedRef.current = raw;

      // The native slider reports a float. Even with discrete steps it can
      // arrive as 2.0000001, which would index past the array, so the value
      // is rounded to the nearest position first.
      const next = Math.round(raw);
      const days = CLEANUP_INTERVALS[next];
      if (!days) return;
      setDraftStep(next);

      // The user is choosing. A change arriving from another client must not
      // move the slider under their finger.
      draftingRef.current = true;

      // While cleanup is off the slider is a preview. It writes nothing, so
      // the range can be chosen without arming anything.
      if (!settings.cleanupEnabled) return;

      scheduleCommit(days);
      scheduleReconcile();
    },
    [scheduleCommit, scheduleReconcile, settings.cleanupEnabled],
  );

  const onSlideFinished = useCallback(() => {
    // The user lifted their finger, so the choice is settled.
    draftingRef.current = false;

    // The slider may have moved without JS hearing about it. If the value it
    // last reported differs from what JS recorded, adopt it — that is what
    // the user actually chose.
    const touched = lastTouchedRef.current;
    if (touched !== null) {
      const next = Math.round(touched);
      if (next !== draftStep && CLEANUP_INTERVALS[next]) {
        setDraftStep(next);
      }
    }

    // If the debounce is still pending, commit now rather than making them
    // wait out the timer.
    if (commitTimer.current && settings.cleanupEnabled) {
      clearTimeout(commitTimer.current);
      commitTimer.current = null;
      void save({ ...settings, cleanupIntervalDays: interval });
    }
  }, [draftStep, interval, save, settings]);

  /**
   * The colours the slider is painted with.
   *
   * While cleanup is off the slider is drawn in the colours Material 3 uses
   * for a disabled control, but it stays interactive: the range can be
   * chosen before the thing that acts on it is switched on.
   */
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
