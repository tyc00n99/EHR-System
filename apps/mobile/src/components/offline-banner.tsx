import { Pressable, StyleSheet, Text, View } from "react-native";
import { color, radius, type } from "@/lib/theme";
import { dismissRejected } from "@/lib/offline-queue";
import { useSync } from "@/lib/sync";

const KIND = { clock_in: "Clock in", clock_out: "Clock out", service_note: "Note" } as const;

/** One line while anything waits on the phone, and every record the agency refused, with its reason. */
export function OfflineBanner() {
  const { waiting, rejected, online, syncing, flushNow } = useSync();
  if (waiting === 0 && rejected.length === 0 && online) return null;
  return (
    <View style={{ gap: 8, marginBottom: 12 }}>
      {waiting > 0 || !online ? (
        <Pressable accessibilityRole="button" onPress={() => void flushNow()} style={[s.bar, { backgroundColor: color.warnSoft }]}>
          <Text style={[s.text, { color: color.warn }]}>
            {waiting > 0 ? "Saved offline — will sync automatically" : "No connection. Clock in and out still work."}
          </Text>
          {waiting > 0 ? <Text style={[s.meta, { color: color.warn }]}>{syncing ? "Syncing" : `${waiting} waiting`}</Text> : null}
        </Pressable>
      ) : null}
      {rejected.map((r) => (
        <View key={r.clientEventId} style={[s.bar, { backgroundColor: color.dangerSoft, alignItems: "flex-start" }]}>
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
  bar: { borderRadius: radius.field, paddingHorizontal: 14, paddingVertical: 12, flexDirection: "row", alignItems: "center", gap: 12 },
  text: { fontSize: 15, fontWeight: "600", flex: 1 },
  meta: { fontSize: 13, fontWeight: "600", fontVariant: ["tabular-nums"] },
});
