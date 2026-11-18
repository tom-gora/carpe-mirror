import { Host, Slider, Switch } from '@expo/ui/jetpack-compose';
import { fillMaxWidth } from '@expo/ui/jetpack-compose/modifiers';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { useThemeContext } from '@/components/theme-provider';
import { Spacing } from '@/constants/theme';
import { debug } from '@/data/debug';
import { putSettings } from '@/data/remote';
import {
  CLEANUP_INTERVALS,
  DEFAULT_CLEANUP_SETTINGS,
  getCleanupSettings,
  setCleanupSettings,
  type CleanupSettings,
} from '@/data/settings';
import { useTheme } from '@/hooks/use-theme';

import { activeSliderColors, inactiveSliderColors } from './slider-colors';

const LABELS: Record<number, string> = {
  1: '1 day',
  7: '7 days',
  30: '30 days',
  90: '90 days',
  180: '180 days',
  365: '365 days',
};

/**
 * How long the slider must rest before the choice is written.
 *
 * Dragging across the range would otherwise fire one write per position. A
 * second of stillness means the value has settled and the user has stopped
 * fidgeting.
 */
const COMMIT_DEBOUNCE_MS = 1_000;

export function CleanupSection() {
  const { scheme } = useThemeContext();
  const colors = useTheme();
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

  // A pending commit must not fire after the screen goes away.
  useEffect(() => {
    return () => {
      if (commitTimer.current) clearTimeout(commitTimer.current);
    };
  }, []);

  const interval = CLEANUP_INTERVALS[draftStep] ?? CLEANUP_INTERVALS[2];
  const intervalLabel = LABELS[interval];

  const save = useCallback(async (next: CleanupSettings) => {
    debug('settings', 'saving', {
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
      debug('settings', 'server unreachable, kept local value');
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

  const onSlide = useCallback(
    (raw: number) => {
      // The native slider reports a float. Even with discrete steps it can
      // arrive as 2.0000001, which would index past the array, so the value
      // is rounded to the nearest position first.
      const next = Math.round(raw);
      const days = CLEANUP_INTERVALS[next];
      if (!days) return;
      setDraftStep(next);

      // While cleanup is off the slider is a preview. It writes nothing, so
      // the range can be chosen without arming anything.
      if (!settings.cleanupEnabled) return;

      scheduleCommit(days);
    },
    [scheduleCommit, settings.cleanupEnabled],
  );

  const onSlideFinished = useCallback(() => {
    // The user lifted their finger. If the debounce is still pending, commit
    // now rather than making them wait out the timer.
    if (commitTimer.current && settings.cleanupEnabled) {
      clearTimeout(commitTimer.current);
      commitTimer.current = null;
      void save({ ...settings, cleanupIntervalDays: interval });
    }
  }, [interval, save, settings]);

  const summary = useMemo(
    () => (settings.cleanupEnabled ? intervalLabel : 'Off'),
    [intervalLabel, settings.cleanupEnabled],
  );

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
          <ThemedText style={styles.rowTitle}>
            Daily clean notes older than
          </ThemedText>
          <ThemedText themeColor="textSecondary" style={styles.rowSummary}>
            {summary}
          </ThemedText>
        </View>

        <View style={styles.switchHost}>
          <Host colorScheme={scheme} matchContents style={styles.switchHostInner}>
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
              colors={sliderColors}              modifiers={[fillMaxWidth()]}
            />
          </Host>
        </View>
      </View>

      <ThemedText themeColor="textSecondary" style={styles.advice}>
        {settings.cleanupEnabled
          ? 'Notes older than this will be permanently deleted at midnight'
          : 'Consider periodically cleaning old notes to prevent accumulating of data'}
      </ThemedText>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    gap: Spacing.two,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.three,
  },
  rowText: {
    flex: 1,
    gap: Spacing.one,
  },
  rowTitle: {
    fontWeight: '500',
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
    fontWeight: '600',
  },
  sliderHost: {
    width: '100%',
    height: 48,
  },
  sliderHostInner: {
    width: '100%',
    height: 48,
  },
  advice: {
    fontSize: 13,
    lineHeight: 18,
  },
});
