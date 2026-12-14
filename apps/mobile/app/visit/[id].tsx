import { useEffect, useRef, useState } from "react";
import { Alert, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useRouter } from "expo-router";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { fmtTime } from "@/lib/format";
import { punchFix, useLiveGps } from "@/lib/location";
import { clockOut, getDraft, queueNote, saveDraft, type NoteDraft } from "@/lib/shift";
import { color, figures, radius, type } from "@/lib/theme";
import type { TaskStatus } from "@/lib/types";
import { useActiveVisit } from "@/lib/use-active-visit";
import { CodeKeypad } from "@/components/code-keypad";
import { OfflineBanner } from "@/components/offline-banner";
import { TimerPill } from "@/components/timer-pill";
import { VoiceRecorder } from "@/components/voice-recorder";
import { Button, Card, SectionLabel } from "@/components/ui";

const CHOICES: { key: TaskStatus; label: string }[] = [
  { key: "met", label: "Done" },
  { key: "partial", label: "Partly" },
  { key: "not_met", label: "Not done" },
];

/**
 * The visit in progress: duties, the shift note, the client's signature (their 6-digit code, or why
 * they could not sign), then Clock Out. The note is saved on the phone as it is typed, so a dead
 * battery or a lost signal never loses it.
 */
export default function VisitScreen() {
  const router = useRouter();
  const today = useQuery({ queryKey: ["today"], queryFn: api.today });
  const { visit, ready } = useActiveVisit(today.data);
  const gps = useLiveGps(!!visit);
  const [draft, setDraft] = useState<NoteDraft>({ tasks: {}, narrative: "" });
  const [loaded, setLoaded] = useState(false);
  const [mode, setMode] = useState<"pin" | "unable">("pin");
  const [code, setCode] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const client = today.data?.clients.find((c) => c.personId === visit?.personId);

  useEffect(() => {
    if (!visit || loaded) return;
    getDraft(visit).then((d) => { setDraft(d); setLoaded(true); }).catch(() => setLoaded(true));
  }, [visit, loaded]);

  useEffect(() => {
    if (client && !client.hasSigningCode) setMode("unable");
  }, [client]);

  // Autosave the draft three seconds after the last change.
  useEffect(() => {
    if (!visit || !loaded) return;
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => void saveDraft(visit, draft), 3000);
    return () => {
      if (saveTimer.current) clearTimeout(saveTimer.current);
    };
  }, [visit, draft, loaded]);

  useEffect(() => {
    if (ready && !visit) router.replace("/");
  }, [ready, visit, router]);

  if (!visit) return <SafeAreaView style={{ flex: 1, backgroundColor: color.cream }} />;

  const tasks = visit.tasks.length > 0 ? visit.tasks : client?.tasks ?? [];
  const noteOk = draft.narrative.trim().length > 0;
  const sigOk = mode === "pin" ? code.length === 6 : reason.trim().length >= 5;

  const setTask = (codeKey: string, st: TaskStatus) =>
    setDraft((d) => ({ ...d, tasks: { ...d.tasks, [codeKey]: d.tasks[codeKey] === st ? "planned" : st } }));

  const saveNote = async () => {
    await queueNote(visit, draft);
    Alert.alert("Note saved", "It goes to the agency with or without a signal.");
  };

  const finish = async () => {
    if (!noteOk) return Alert.alert("Write the shift note first", "Say what you did with the client during this visit.");
    if (!sigOk) return Alert.alert(mode === "pin" ? "The client's code has 6 digits" : "Say why the client could not sign");
    setBusy(true);
    try {
      const tappedAt = new Date();
      await clockOut(visit, draft, mode === "pin" ? { mode: "pin", code } : { mode: "unable", reason: reason.trim() }, await punchFix(gps), tappedAt);
      router.replace("/");
    } catch {
      Alert.alert("Could not clock out", "Try again. Your note is saved on this phone.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <SafeAreaView edges={["top", "bottom"]} style={{ flex: 1, backgroundColor: color.cream }}>
      <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={{ flex: 1 }}>
        <ScrollView contentContainerStyle={{ padding: 20, paddingBottom: 40 }} keyboardShouldPersistTaps="handled">
          <Pressable onPress={() => router.back()} hitSlop={10} style={{ marginBottom: 12 }}>
            <Text style={{ color: color.muted, fontWeight: "600" }}>‹ Today</Text>
          </Pressable>
          <TimerPill since={visit.clockInAt} label={visit.clientName} />
          <Text style={[type.small, figures, { marginTop: 8 }]}>{visit.serviceLabel}, clocked in at {fmtTime(visit.clockInAt)}</Text>
          <View style={{ marginTop: 12 }}><OfflineBanner /></View>

          <SectionLabel>Duties</SectionLabel>
          <Card style={{ gap: 14 }}>
            {tasks.length === 0 ? <Text style={type.small}>No planned duties for this client.</Text> : null}
            {tasks.map((t) => (
              <View key={t.code} style={{ gap: 8 }}>
                <Text style={type.body}>{t.label}</Text>
                <View style={{ flexDirection: "row", gap: 8 }}>
                  {CHOICES.map((c) => {
                    const on = draft.tasks[t.code] === c.key;
                    return (
                      <Pressable
                        key={c.key}
                        accessibilityRole="button"
                        accessibilityState={{ selected: on }}
                        onPress={() => setTask(t.code, c.key)}
                        style={[s.choice, on && { backgroundColor: color.espresso, borderColor: color.espresso }]}
                      >
                        <Text style={[s.choiceText, on && { color: color.white }]}>{c.label}</Text>
                      </Pressable>
                    );
                  })}
                </View>
              </View>
            ))}
          </Card>

          <SectionLabel>Shift note</SectionLabel>
          <Card>
            <TextInput
              multiline
              value={draft.narrative}
              onChangeText={(narrative) => setDraft((d) => ({ ...d, narrative }))}
              placeholder={`What did you and ${visit.firstName} do today?`}
              placeholderTextColor={color.hint}
              style={s.note}
              maxLength={4000}
              textAlignVertical="top"
            />
            <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginTop: 8 }}>
              <Text style={[type.small, figures]}>{draft.narrative.length} / 4000</Text>
              <Button tone="quiet" label="Save note" onPress={() => void saveNote()} disabled={!noteOk} />
            </View>
            <View style={{ marginTop: 16 }}>
              <VoiceRecorder visit={visit} />
            </View>
          </Card>

          <SectionLabel>Client signature</SectionLabel>
          <Card>
            <View style={s.seg}>
              {(["pin", "unable"] as const).map((m) => (
                <Pressable key={m} onPress={() => setMode(m)} style={[s.segItem, mode === m && s.segOn]} accessibilityRole="button" accessibilityState={{ selected: mode === m }}>
                  <Text style={[s.segText, mode === m && { color: color.ink }]}>{m === "pin" ? `${visit.firstName} signs` : "Client unable to sign"}</Text>
                </Pressable>
              ))}
            </View>
            {mode === "pin" ? (
              <View style={{ marginTop: 16 }}>
                <Text style={[type.small, { textAlign: "center", marginBottom: 12 }]}>Hand the phone to {visit.firstName}. Only {visit.firstName} enters the code.</Text>
                {client && !client.hasSigningCode ? <Text style={{ color: color.warn, textAlign: "center", marginBottom: 12 }}>{visit.firstName} has no signing code yet. Ask the office.</Text> : null}
                <CodeKeypad value={code} onChange={setCode} />
              </View>
            ) : (
              <TextInput
                multiline
                value={reason}
                onChangeText={setReason}
                placeholder="Why could the client not sign? For example: asleep at the end of the visit."
                placeholderTextColor={color.hint}
                style={[s.note, { minHeight: 96, marginTop: 16 }]}
                maxLength={500}
                textAlignVertical="top"
              />
            )}
          </Card>

          <View style={{ marginTop: 24 }}>
            <Button label="Clock out" big busy={busy} disabled={!noteOk || !sigOk} onPress={() => void finish()} />
            <Text style={[type.small, { textAlign: "center", marginTop: 10 }]}>Your location is checked once, at clock-out.</Text>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  choice: { flex: 1, minHeight: 42, borderRadius: radius.pill, borderWidth: 1, borderColor: color.line, alignItems: "center", justifyContent: "center", backgroundColor: color.card },
  choiceText: { fontSize: 15, fontWeight: "600", color: color.ink },
  note: { minHeight: 160, fontSize: 17, lineHeight: 24, color: color.ink, borderRadius: radius.field, borderWidth: 1, borderColor: color.line, padding: 12, backgroundColor: color.card },
  seg: { flexDirection: "row", backgroundColor: color.well, borderRadius: radius.pill, padding: 4 },
  segItem: { flex: 1, minHeight: 40, borderRadius: radius.pill, alignItems: "center", justifyContent: "center" },
  segOn: { backgroundColor: color.card },
  segText: { fontSize: 14, fontWeight: "600", color: color.muted },
});
