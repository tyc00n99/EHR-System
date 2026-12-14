import { useEffect, useRef, useState } from "react";
import { Animated, Pressable, StyleSheet, Text, View } from "react-native";
import { color, figures, radius, type } from "@/lib/theme";
import { dismissRejected } from "@/lib/offline-queue";
import { useSync } from "@/lib/sync";

const KIND = { clock_in: "Clock in", clock_out: "Clock out", service_note: "Note", voice_note: "Voice note" } as const;
const SYNCED_MS = 2500;

/**
 * A calm pill that says where the caregiver's records are: saved on the phone, syncing, or synced
 * (which shows for a moment, then fades). Below it, anything the office kept for review and
 * anything the agency refused, each with its reason. Nothing here asks the caregiver to retry: the
 * queue retries by itself.
 */
export function OfflineBanner() {
  const { waiting, rejected, kept, online, syncing, syncedAt, flushNow } = useSync();
  const [showSynced, setShowSynced] = useState(false);
  const fade = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    if (!syncedAt) return;
    setShowSynced(true);
    fade.setValue(1);
    const t = setTimeout(() => {
      Animated.timing(fade, { toValue: 0, duration: 400, useNativeDriver: true }).start(() => setShowSynced(false));
    }, SYNCED_MS);
    return () => clearTimeout(t);
  }, [syncedAt, fade]);

  const pill =
    waiting > 0
      ? { tone: "wait" as const, text: syncing && online ? "Syncing" : "Saved on phone, will sync when back online", count: waiting }
      : !online
        ? { tone: "wait" as const, text: "No signal. Clock in and out still work.", count: 0 }
        : showSynced
          ? { tone: "ok" as const, text: "Synced", count: 0 }
          : null;

  if (!pill && rejected.length === 0 && kept.length === 0) return null;
  return (
    <View style={{ gap: 8, marginBottom: 12 }}>
      {pill ? (
        <Animated.View style={{ opacity: pill.tone === "ok" ? fade : 1, alignSelf: "flex-start" }}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={pill.count > 0 ? `${pill.text}. ${pill.count} waiting. Tap to try now.` : pill.text}
            onPress={() => void flushNow()}
            hitSlop={8}
            style={[s.pill, { backgroundColor: pill.tone === "ok" ? color.okSoft : color.well }]}
          >
            <View style={[s.dot, { backgroundColor: pill.tone === "ok" ? color.ok : color.hint }]} />
            <Text style={[s.pillText, { color: pill.tone === "ok" ? color.ok : color.ink }]}>{pill.text}</Text>
            {pill.count > 0 ? <Text style={[s.count, figures]}>{pill.count}</Text> : null}
          </Pressable>
        </Animated.View>
      ) : null}
      {kept.map((r) => (
        <View key={r.clientEventId} style={[s.bar, { backgroundColor: color.card, borderColor: color.line, borderWidth: 1 }]}>
          <View style={{ flex: 1 }}>
            <Text style={[s.text, { color: color.ink }]}>{KIND[r.type]} kept for office review</Text>
            <Text style={[type.small, { marginTop: 2 }]}>{r.message ?? "The office changed this visit while you were offline. Your record is saved for them."}</Text>
          </View>
          <Pressable accessibilityRole="button" accessibilityLabel="Got it" onPress={() => void dismissRejected(r.clientEventId)} hitSlop={10}>
            <Text style={[s.meta, { color: color.muted }]}>Got it</Text>
          </Pressable>
        </View>
      ))}
      {rejected.map((r) => (
        <View key={r.clientEventId} style={[s.bar, { backgroundColor: color.dangerSoft }]}>
          <View style={{ flex: 1 }}>
            <Text style={[s.text, { color: color.danger }]}>{KIND[r.type]} not accepted</Text>
            <Text style={[type.small, { color: color.danger, marginTop: 2 }]}>{r.message ?? "The agency refused this record."}</Text>
          </View>
          <Pressable accessibilityRole="button" accessibilityLabel="Dismiss" onPress={() => void dismissRejected(r.clientEventId)} hitSlop={10}>
            <Text style={[s.meta, { color: color.danger }]}>Dismiss</Text>
          </Pressable>
        </View>
      ))}
    </View>
  );
}

const s = StyleSheet.create({
  pill: { flexDirection: "row", alignItems: "center", gap: 8, borderRadius: radius.pill, paddingHorizontal: 14, minHeight: 36 },
  dot: { width: 6, height: 6, borderRadius: 3 },
  pillText: { fontSize: 14, fontWeight: "600" },
  count: { fontSize: 13, fontWeight: "600", color: color.muted },
  bar: { borderRadius: radius.field, paddingHorizontal: 14, paddingVertical: 12, flexDirection: "row", alignItems: "flex-start", gap: 12 },
  text: { fontSize: 15, fontWeight: "600" },
  meta: { fontSize: 13, fontWeight: "600" },
});
