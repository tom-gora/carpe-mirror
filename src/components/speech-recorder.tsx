import { createAudioPlayer, setAudioModeAsync } from 'expo-audio';
import { File } from 'expo-file-system';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import {
  PermissionStatus,
  RecorderState,
  UpdateFrequency,
  Waveform,
  useAudioPermission,
  type IWaveformRef,
} from '@simform_solutions/react-native-audio-waveform';

import { MicIcon, StopIcon } from '@/components/icons';
import { ThemedText } from '@/components/themed-text';
import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';

const MAX_DURATION_MS = 60_000;

export function SpeechRecorder() {
  const theme = useTheme();
  const liveRef = useRef<IWaveformRef>(null);
  const { checkHasAudioRecorderPermission, getAudioRecorderPermission } =
    useAudioPermission();

  const [permission, setPermission] = useState<PermissionStatus | null>(null);
  const [recorderState, setRecorderState] = useState<RecorderState>(
    RecorderState.stopped,
  );
  const [lastRecording, setLastRecording] = useState<string | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const maxDurationTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    let cancelled = false;
    void checkHasAudioRecorderPermission().then((status) => {
      if (!cancelled) setPermission(status);
    });
    return () => {
      cancelled = true;
    };
  }, [checkHasAudioRecorderPermission]);

  useEffect(() => {
    // Allow playback through silent mode on Android so the debug playback
    // is audible without the user enabling media volume manually.
    void setAudioModeAsync({ playsInSilentMode: true });
  }, []);

  useEffect(
    () => () => {
      if (maxDurationTimer.current) clearTimeout(maxDurationTimer.current);
      void liveRef.current?.stopRecord?.().catch(() => {});
      void liveRef.current?.stopPlayer?.().catch(() => {});
    },
    [],
  );

  const ensurePermission = useCallback(async (): Promise<boolean> => {
    let status = await checkHasAudioRecorderPermission();
    if (status === PermissionStatus.undetermined) {
      status = await getAudioRecorderPermission();
    }
    setPermission(status);
    return status === PermissionStatus.granted;
  }, [checkHasAudioRecorderPermission, getAudioRecorderPermission]);

  const onStop = useCallback(async () => {
    if (maxDurationTimer.current) {
      clearTimeout(maxDurationTimer.current);
      maxDurationTimer.current = null;
    }
    const path = await liveRef.current?.stopRecord();
    if (path) setLastRecording(path);
  }, []);

  const onStart = useCallback(async () => {
    const ok = await ensurePermission();
    if (!ok) return;

    setLastRecording(null);
    const started = await liveRef.current?.startRecord({
      encoder: 1,
      sampleRate: 44100,
      bitRate: 128000,
      fileNameFormat: 'carpe-recording',
      useLegacy: false,
      updateFrequency: UpdateFrequency.medium,
    });
    if (started) {
      maxDurationTimer.current = setTimeout(() => {
        void onStop();
      }, MAX_DURATION_MS);
    }
  }, [ensurePermission, onStop]);

  const onPressMain = useCallback(() => {
    if (recorderState === RecorderState.recording) {
      void onStop();
    } else {
      void onStart();
    }
  }, [onStart, onStop, recorderState]);

  // Dev-only: play the most recent recording once, then delete the file.
  // Uses expo-audio's createAudioPlayer directly — the waveform package's
  // player API is mode-locked (recording or playback, not both on the same
  // ref), so we don't go through it for this throwaway test path.
  const onPlayDebug = useCallback(async () => {
    if (!lastRecording || isPlaying) return;
    setIsPlaying(true);
    const player = createAudioPlayer(lastRecording);
    const sub = player.addListener('playbackStatusUpdate', (status) => {
      if (!status.playing && status.currentTime > 0) {
        sub.remove();
        player.remove();
        try {
          new File(lastRecording).delete();
        } catch {}
        setLastRecording(null);
        setIsPlaying(false);
      }
    });
    try {
      player.play();
    } catch {
      sub.remove();
      player.remove();
      setIsPlaying(false);
    }
  }, [lastRecording, isPlaying]);

  const recording = recorderState === RecorderState.recording;
  const denied = permission === PermissionStatus.denied;

  return (
    <View style={styles.container}>
      <Pressable
        onPress={onPressMain}
        disabled={denied}
        style={({ pressed }) => [styles.micButton, pressed && styles.pressed]}
        accessibilityRole="button"
      >
        {recording ? (
          <StopIcon size={24} color={theme.error} />
        ) : (
          <MicIcon size={24} color={denied ? theme.textSecondary : theme.text} />
        )}
      </Pressable>

      {/*
        Live waveform stays mounted so the ref is set before the user taps.
        Hidden via opacity when idle; the native recorder is not running.
      */}
      <View style={[styles.waveformFill, !recording && styles.hidden]}>
        <Waveform
          mode="live"
          ref={liveRef}
          onRecorderStateChange={setRecorderState}
          candleSpace={2}
          candleWidth={3}
          candleHeightScale={2}
          waveColor={theme.primary}
          containerStyle={styles.waveformFill}
        />
      </View>

      {lastRecording && !recording && (
        <Pressable onPress={onPlayDebug} style={styles.debugButton} disabled={isPlaying}>
          <ThemedText themeColor="primary" style={styles.debugLabel}>
            {isPlaying ? 'Playing…' : '▶ debug'}
          </ThemedText>
        </Pressable>
      )}

      {denied && (
        <ThemedText themeColor="error" style={styles.denied}>
          Microphone permission denied. Enable it in system Settings to use this feature.
        </ThemedText>
      )}
    </View>
  );
}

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
  waveformFill: {
    flex: 1,
    height: 40,
  },
  hidden: {
    opacity: 0,
  },
  debugButton: {
    paddingHorizontal: Spacing.two,
    paddingVertical: Spacing.one,
    borderRadius: Spacing.two,
    borderWidth: 1,
    borderColor: '#888',
  },
  debugLabel: {
    fontSize: 12,
    fontWeight: '500',
  },
  denied: {
    fontSize: 12,
    lineHeight: 16,
  },
});
