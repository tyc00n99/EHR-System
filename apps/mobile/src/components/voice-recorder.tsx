import { useEffect, useRef, useState } from "react";
import { Alert, Linking, Pressable, StyleSheet, Text, View } from "react-native";
import * as Haptics from "expo-haptics";
import { requestRecordingPermissionsAsync, setAudioModeAsync, useAudioRecorder, useAudioRecorderState, type RecordingOptions, RecordingPresets } from "expo-audio";
import { queueVoiceNote, type ActiveVisit } from "@/lib/shift";
import { color, figures, radius, type } from "@/lib/theme";

/** Mono speech at 64 kbps: about eight minutes fits the agency's 4 MB limit, so cap at five. */
const SPEECH: RecordingOptions = {
  ...RecordingPresets.HIGH_QUALITY,
  numberOfChannels: 1,
  bitRate: 64_000,
  sampleRate: 22_050,
};
const MAX_MS = 5 * 60_000;

const clock = (ms: number) => {
  const s = Math.floor(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

/**
 * One large button to record a spoken note during the visit, sized for gloved hands. The clip is
 * kept privately on the phone and sent to the agency after clock-out, then deleted from the phone.
 */
export function VoiceRecorder({ visit, onSaved }: { visit: ActiveVisit; onSaved?: () => void }) {
  const recorder = useAudioRecorder(SPEECH);
  const state = useAudioRecorderState(recorder, 250);
  const [busy, setBusy] = useState(false);
  const startedAt = useRef<Date | null>(null);
  const elapsed = Math.round(state.durationMillis ?? 0);

  const stop = async () => {
    if (!state.isRecording) return;
    setBusy(true);
    try {
      await recorder.stop();
      const uri = recorder.uri;
      if (uri && startedAt.current) {
        await queueVoiceNote(visit, uri, elapsed, startedAt.current);
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
        onSaved?.();
      }
    } catch {
      Alert.alert("Could not save the recording", "Try again, or type the note instead.");
    } finally {
      startedAt.current = null;
      setBusy(false);
      await setAudioModeAsync({ allowsRecording: false }).catch(() => {});
    }
  };

  // Stop at the length limit rather than lose a clip the agency would refuse.
  useEffect(() => {
    if (state.isRecording && elapsed >= MAX_MS) void stop();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.isRecording, elapsed]);

  const start = async () => {
    const perm = await requestRecordingPermissionsAsync();
    if (!perm.granted) {
      Alert.alert("Microphone is off", "Turn on the microphone for EVVora in Settings to record a note.", [
        { text: "Not now", style: "cancel" },
        { text: "Open Settings", onPress: () => void Linking.openSettings() },
      ]);
      return;
    }
    setBusy(true);
    try {
      await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
      await recorder.prepareToRecordAsync();
      recorder.record();
      startedAt.current = new Date();
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
    } catch {
      Alert.alert("Could not start recording", "Try again, or type the note instead.");
    } finally {
      setBusy(false);
    }
  };

  const recording = state.isRecording;
  return (
    <View style={{ gap: 8 }}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={recording ? `Stop recording, ${clock(elapsed)}` : "Record a voice note"}
        accessibilityState={{ busy }}
        disabled={busy}
        onPress={() => void (recording ? stop() : start())}
        style={({ pressed }) => [s.btn, recording ? s.on : s.off, pressed && { transform: [{ scale: 0.98 }] }, busy && { opacity: 0.6 }]}
      >
        <View style={[s.mark, recording ? s.markOn : s.markOff]} />
        <Text style={[s.label, recording && { color: color.white }]}>{recording ? "Stop and save" : "Record a voice note"}</Text>
        {recording ? <Text style={[s.time, figures]}>{clock(elapsed)}</Text> : null}
      </Pressable>
      <Text style={[type.small, { textAlign: "center" }]}>
        {recording ? "Up to 5 minutes. Speak about the visit; the office will listen." : "Saved on this phone, sent after you clock out."}
      </Text>
    </View>
  );
}

const s = StyleSheet.create({
  btn: { minHeight: 64, borderRadius: radius.pill, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 12, paddingHorizontal: 20 },
  off: { backgroundColor: color.card, borderWidth: 1, borderColor: color.line },
  on: { backgroundColor: color.clay },
  mark: { width: 16, height: 16 },
  markOff: { borderRadius: 8, backgroundColor: color.clay },
  markOn: { borderRadius: 3, backgroundColor: color.white },
  label: { fontSize: 17, fontWeight: "600", color: color.ink },
  time: { fontSize: 17, fontWeight: "600", color: color.white },
});
