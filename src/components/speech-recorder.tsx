/**
 * Speech-to-note recorder.
 *
 * Wraps `@appcitor/react-native-voice-to-text`, which owns the Android
 * `SpeechRecognizer`. The lib captures audio itself; we don't see the
 * samples — we only see the resulting text.
 *
 * Earlier versions tried to drive a live waveform-style bar indicator from
 * the lib's `VOLUME_CHANGED` and `AUDIO_BUFFER` events. Both fire too
 * sparsely or not at all on some OEM recognizers to produce visible motion
 * during normal speech, and chasing tuning for an indicator that doesn't
 * actually reflect live audio turned out to be more trouble than the
 * indicator was worth. Replaced with a simple animated textual marker that
 * says "recording…" — honest about what it is.
 *
 * UI phases:
 *   - idle       mic icon
 *   - listening  pulsing "recording" text indicator
 *   - processing cycling "…" dots
 *   - error      mic icon + red error message
 *
 * On `END` the latest `RESULTS.value` is committed to the parent via
 * `onTranscript`. The parent (Write screen) drops the text into the
 * composer draft.
 */

import {
  addEventListener,
  destroy,
  isRecognitionAvailable,
  startListening,
  stopListening,
  VoiceToTextEvents,
} from '@appcitor/react-native-voice-to-text';
import React, { useEffect, useRef, useState } from 'react';
import {
  PermissionsAndroid,
  Pressable,
  StyleSheet,
  View,
} from 'react-native';
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';

import { MicIcon, StopIcon } from '@/components/icons';
import { ThemedText } from '@/components/themed-text';
import { Spacing } from '@/constants/theme';
import { Typography } from '@/constants/typography';
import { debug } from '@/data/debug';
import { useTheme } from '@/hooks/use-theme';

/** Tickers for the cycling dots during the processing phase. */
const DOT_FRAMES = ['.', '..', '...'];
const DOT_TICK_MS = 400;

/** Pulse duration for the "recording" wordmark opacity oscillation. */
const PULSE_MS = 900;

/**
 * Android error codes the lib's docs say are not failures — they mean "I
 * stopped listening and heard nothing". Swallow them.
 */
const SPEECH_ERROR_NO_MATCH = 7;
const SPEECH_ERROR_TIMEOUT = 6;

export type SpeechRecorderProps = {
  /** Called when a session ends with a recognised transcript. */
  onTranscript: (text: string) => void;
};

type Phase = 'idle' | 'listening' | 'processing' | 'error';

export function SpeechRecorder({ onTranscript }: SpeechRecorderProps) {
  const theme = useTheme();

  const [phase, setPhase] = useState<Phase>('idle');
  const [permissionDenied, setPermissionDenied] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  /**
   * The most recent transcript we've seen. `PARTIAL_RESULTS` and `RESULTS`
   * both write here; `END` reads once and hands off.
   */
  const latestTranscriptRef = useRef<string>('');

  const [dotIndex, setDotIndex] = useState(0);

  // Latest `onTranscript` callback in a ref — passed in by the parent and
  // safe to read from inside the lib's event handlers without re-subscribing.
  const onTranscriptRef = useRef(onTranscript);
  useEffect(() => {
    onTranscriptRef.current = onTranscript;
  }, [onTranscript]);

  // Opacity oscillator for the "recording" wordmark. 0.4 → 1.0 → 0.4 over
  // PULSE_MS, repeating while the recorder is in the listening phase.
  const pulse = useSharedValue(0.4);
  useEffect(() => {
    if (phase !== 'listening') {
      pulse.value = withTiming(0.4, { duration: 200 });
      return;
    }
    pulse.value = withRepeat(
      withTiming(1, { duration: PULSE_MS, easing: Easing.inOut(Easing.quad) }),
      -1,
      true,
    );
  }, [phase, pulse]);

  useEffect(() => {
    let cancelled = false;
    PermissionsAndroid.check(
      PermissionsAndroid.PERMISSIONS.RECORD_AUDIO,
    ).then((granted) => {
      if (!cancelled && !granted) setPermissionDenied(true);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // Phase tickers ----------------------------------------------------------------

  useEffect(() => {
    if (phase !== 'processing') return;

    const timer = setInterval(() => {
      setDotIndex((i) => (i + 1) % DOT_FRAMES.length);
    }, DOT_TICK_MS);
    return () => clearInterval(timer);
  }, [phase]);

  // Subscriptions ---------------------------------------------------------------

  useEffect(() => {
    const commitAndReset = () => {
      const text = latestTranscriptRef.current.trim();
      latestTranscriptRef.current = '';
      if (text.length > 0) {
        onTranscriptRef.current(text);
      }
      setPhase('idle');
    };

    const subs = [
      addEventListener(VoiceToTextEvents.START, () => {
        debug('stt', 'start');
        latestTranscriptRef.current = '';
        setErrorMessage(null);
        setPhase('listening');
      }),

      addEventListener(VoiceToTextEvents.PARTIAL_RESULTS, (e) => {
        if (e.value) latestTranscriptRef.current = e.value;
      }),

      addEventListener(VoiceToTextEvents.RESULTS, (e) => {
        debug('stt', 'results', { value: e.value, isFinal: e.isFinal });
        if (e.value) latestTranscriptRef.current = e.value;
      }),

      addEventListener(VoiceToTextEvents.ERROR, (e) => {
        debug('stt', 'error', { code: e.code, message: e.message });

        if (e.code === SPEECH_ERROR_NO_MATCH || e.code === SPEECH_ERROR_TIMEOUT) {
          commitAndReset();
          return;
        }

        setErrorMessage(e.message);
        setPhase('error');
      }),

      addEventListener(VoiceToTextEvents.END, () => {
        debug('stt', 'end');
        commitAndReset();
      }),
    ];

    return () => {
      for (const sub of subs) sub.remove();
      void destroy();
    };
  }, []);

  // User actions ----------------------------------------------------------------

  const ensurePermission = async (): Promise<boolean> => {
    const already = await PermissionsAndroid.check(
      PermissionsAndroid.PERMISSIONS.RECORD_AUDIO,
    );
    if (already) {
      setPermissionDenied(false);
      return true;
    }

    const result = await PermissionsAndroid.request(
      PermissionsAndroid.PERMISSIONS.RECORD_AUDIO,
    );
    const granted = result === PermissionsAndroid.RESULTS.GRANTED;
    setPermissionDenied(!granted);
    return granted;
  };

  const onTap = async () => {
    if (phase === 'processing' || phase === 'error') return;

    if (phase === 'listening') {
      setPhase('processing');
      void stopListening();
      return;
    }

    const ok = await ensurePermission();
    if (!ok) {
      setErrorMessage('Microphone permission required.');
      setPhase('error');
      return;
    }

    const available = await isRecognitionAvailable().catch(() => false);
    if (!available) {
      setErrorMessage('Speech recognition is not available on this device.');
      setPhase('error');
      return;
    }

    try {
      await startListening();
    } catch (error) {
      debug('stt', 'start failed', { error: String(error) });
      setErrorMessage(
        error instanceof Error ? error.message : 'Could not start recording.',
      );
      setPhase('error');
    }
  };

  // Render ----------------------------------------------------------------------

  const listening = phase === 'listening';
  const dots = DOT_FRAMES[dotIndex];

  return (
    <View style={styles.container}>
      <Pressable
        onPress={onTap}
        disabled={permissionDenied && phase === 'idle'}
        style={({ pressed }) => [styles.micButton, pressed && styles.pressed]}
        accessibilityRole="button"
        accessibilityLabel={listening ? 'Stop recording' : 'Start recording'}
      >
        {listening ? (
          <StopIcon size={24} color={theme.error} />
        ) : (
          <MicIcon
            size={24}
            color={permissionDenied ? theme.textSecondary : theme.text}
          />
        )}
      </Pressable>

      <View style={styles.indicatorSlot}>
        {phase === 'listening' && <RecordingIndicator opacity={pulse} />}
        {phase === 'processing' && (
          <ThemedText themeColor="textSecondary" style={styles.indicatorText}>
            {dots}
          </ThemedText>
        )}
      </View>

      {(permissionDenied || (phase === 'error' && errorMessage)) && (
        <ThemedText themeColor="error" style={styles.denied}>
          {permissionDenied
            ? 'Microphone permission denied. Enable it in system Settings to use this feature.'
            : errorMessage}
        </ThemedText>
      )}
    </View>
  );
}

// -----------------------------------------------------------------------------
// Recording indicator
// -----------------------------------------------------------------------------

function RecordingIndicator({
  opacity,
}: {
  opacity: SharedValue<number>;
}) {
  const animatedStyle = useAnimatedStyle(() => ({
    opacity: opacity.value,
  }));

  return (
    <Animated.View style={animatedStyle}>
      <ThemedText themeColor="primary" style={styles.indicatorText}>
        recording…
      </ThemedText>
    </Animated.View>
  );
}

// -----------------------------------------------------------------------------
// Styles
// -----------------------------------------------------------------------------

const styles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    flex: 1,
    minWidth: 0,
  },
  micButton: {
    padding: Spacing.one,
    justifyContent: 'center',
    alignItems: 'center',
  },
  pressed: {
    opacity: 0.6,
  },
  indicatorSlot: {
    flex: 1,
    minHeight: 24,
    justifyContent: 'center',
    alignItems: 'flex-start',
  },
  indicatorText: {
    ...Typography.noteBody,
    opacity: 0.85,
  },
  denied: {
    fontSize: 12,
    lineHeight: 16,
  },
});
