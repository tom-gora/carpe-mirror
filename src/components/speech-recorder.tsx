// wraps @appcitor/react-native-voice-to-text, on END calls onTranscript with the recognised text
import {
  addEventListener,
  destroy,
  isRecognitionAvailable,
  startListening,
  stopListening,
  VoiceToTextEvents,
} from "@appcitor/react-native-voice-to-text";
import React, { useEffect, useRef, useState } from "react";
import { PermissionsAndroid, Pressable, StyleSheet, View } from "react-native";
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
  type SharedValue,
} from "react-native-reanimated";

import { MicIcon, StopIcon } from "@/components/recorder-icons";
import { ThemedText } from "@/components/themed-text";
import { Spacing } from "@/constants/theme";
import { Typography } from "@/constants/typography";
// simple logger for all custom logic without filtering logcat
import { debug } from "@/log/debug";
import { useTheme } from "@/hooks/use-theme";

const DOT_FRAMES = [".", "..", "..."];
const DOT_TICK_MS = 400;
const PULSE_MS = 900;

// per lib docs these codes mean "nothing recognised", not a failure (i.e. silence recorded)
// signal to close silently and restore base ui, would be noisy and annoying to bother user
const SPEECH_ERROR_NO_MATCH = 7;
const SPEECH_ERROR_TIMEOUT = 6;

export type SpeechRecorderProps = {
  onTranscript: (text: string) => void;
};

type Phase = "idle" | "listening" | "processing" | "error";

export function SpeechRecorder({ onTranscript }: SpeechRecorderProps) {
  const theme = useTheme();

  const [phase, setPhase] = useState<Phase>("idle");
  const [permissionDenied, setPermissionDenied] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // latest transcript from PARTIAL_RESULTS/RESULTS, read once on END
  const latestTranscriptRef = useRef<string>("");

  const [dotIndex, setDotIndex] = useState(0);

  // mirror onTranscript in a ref so event handlers can read latest callback without re-subscribing
  const onTranscriptRef = useRef(onTranscript);
  useEffect(() => {
    onTranscriptRef.current = onTranscript;
  }, [onTranscript]);

  const pulse = useSharedValue(0.4);
  useEffect(() => {
    if (phase !== "listening") {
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
    PermissionsAndroid.check(PermissionsAndroid.PERMISSIONS.RECORD_AUDIO).then(
      (granted) => {
        if (!cancelled && !granted) setPermissionDenied(true);
      },
    );
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (phase !== "processing") return;
    const timer = setInterval(() => {
      setDotIndex((i) => (i + 1) % DOT_FRAMES.length);
    }, DOT_TICK_MS);
    return () => clearInterval(timer);
  }, [phase]);

  useEffect(() => {
    const commitAndReset = () => {
      const text = latestTranscriptRef.current.trim();
      latestTranscriptRef.current = "";
      if (text.length > 0) {
        onTranscriptRef.current(text);
      }
      setPhase("idle");
    };

    const subs = [
      addEventListener(VoiceToTextEvents.START, () => {
        debug("stt", "start");
        latestTranscriptRef.current = "";
        setErrorMessage(null);
        setPhase("listening");
      }),

      addEventListener(VoiceToTextEvents.PARTIAL_RESULTS, (e) => {
        if (e.value) latestTranscriptRef.current = e.value;
      }),

      addEventListener(VoiceToTextEvents.RESULTS, (e) => {
        debug("stt", "results", { value: e.value, isFinal: e.isFinal });
        if (e.value) latestTranscriptRef.current = e.value;
      }),

      addEventListener(VoiceToTextEvents.ERROR, (e) => {
        debug("stt", "error", { code: e.code, message: e.message });
        if (
          e.code === SPEECH_ERROR_NO_MATCH ||
          e.code === SPEECH_ERROR_TIMEOUT
        ) {
          commitAndReset();
          return;
        }
        setErrorMessage(e.message);
        setPhase("error");
      }),

      addEventListener(VoiceToTextEvents.END, () => {
        debug("stt", "end");
        commitAndReset();
      }),
    ];

    return () => {
      for (const sub of subs) sub.remove();
      void destroy();
    };
  }, []);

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
    if (phase === "processing" || phase === "error") return;

    if (phase === "listening") {
      setPhase("processing");
      void stopListening();
      return;
    }

    const ok = await ensurePermission();
    if (!ok) {
      setErrorMessage("Microphone permission required.");
      setPhase("error");
      return;
    }

    // bail early if device cant recognise at all
    const available = await isRecognitionAvailable().catch(() => false);
    if (!available) {
      setErrorMessage("Speech recognition is not available on this device.");
      setPhase("error");
      return;
    }

    try {
      await startListening();
    } catch (error) {
      debug("stt", "start failed", { error: String(error) });
      setErrorMessage(
        error instanceof Error ? error.message : "Could not start recording.",
      );
      setPhase("error");
    }
  };

  const listening = phase === "listening";
  const dots = DOT_FRAMES[dotIndex];

  return (
    <View style={styles.container}>
      <Pressable
        onPress={onTap}
        disabled={permissionDenied && phase === "idle"}
        style={({ pressed }) => [styles.micButton, pressed && styles.pressed]}
        accessibilityRole="button"
        accessibilityLabel={listening ? "Stop recording" : "Start recording"}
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
        {phase === "listening" && <RecordingIndicator opacity={pulse} />}
        {phase === "processing" && (
          <ThemedText themeColor="textSecondary" style={styles.indicatorText}>
            {dots}
          </ThemedText>
        )}
      </View>

      {(permissionDenied || (phase === "error" && errorMessage)) && (
        <ThemedText themeColor="error" style={styles.denied}>
          {permissionDenied
            ? "Microphone permission denied. Enable it in system Settings to use this feature."
            : errorMessage}
        </ThemedText>
      )}
    </View>
  );
}

function RecordingIndicator({ opacity }: { opacity: SharedValue<number> }) {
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

const styles = StyleSheet.create({
  container: {
    flexDirection: "row",
    alignItems: "center",
    gap: Spacing.two,
    flex: 1,
    minWidth: 0,
  },
  micButton: {
    padding: Spacing.one,
    justifyContent: "center",
    alignItems: "center",
  },
  pressed: {
    opacity: 0.6,
  },
  indicatorSlot: {
    flex: 1,
    minHeight: 24,
    justifyContent: "center",
    alignItems: "flex-start",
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
