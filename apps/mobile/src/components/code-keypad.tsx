import { useEffect, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import * as Haptics from "expo-haptics";
import { color, radius } from "@/lib/theme";

/**
 * The client's 6-digit signing code, as the web clock draws it: two groups of three slots, each digit
 * readable for a moment and then masked, and a large 3 x 4 keypad, so the phone's keyboard never
 * opens. The client types it; nobody types it for them.
 */
export function CodeKeypad({ value, onChange, error }: { value: string; onChange: (v: string) => void; error?: boolean }) {
  const [shown, setShown] = useState(false);
  const [fresh, setFresh] = useState<number | null>(null);

  useEffect(() => {
    if (fresh === null) return;
    const t = setTimeout(() => setFresh(null), 350);
    return () => clearTimeout(t);
  }, [fresh]);

  const press = (k: string) => {
    void Haptics.selectionAsync().catch(() => {});
    if (k === "del") onChange(value.slice(0, -1));
    else if (value.length < 6) {
      onChange(value + k);
      setFresh(value.length);
    }
  };

  const slot = (i: number) => {
    const d = value[i];
    const visible = d !== undefined && (shown || fresh === i);
    return (
      <View key={i} style={[s.slot, value.length === i && s.slotNext, error && { borderColor: color.danger }]}>
        <Text style={s.digit}>{d === undefined ? "" : visible ? d : "•"}</Text>
      </View>
    );
  };

  return (
    <View>
      <View style={s.slots} accessibilityLabel={`${value.length} of 6 digits entered`}>
        <View style={s.group}>{[0, 1, 2].map(slot)}</View>
        <View style={s.group}>{[3, 4, 5].map(slot)}</View>
      </View>
      <Pressable onPress={() => setShown((v) => !v)} hitSlop={8} style={{ alignSelf: "center", marginTop: 8 }}>
        <Text style={{ color: color.muted, fontWeight: "600" }}>{shown ? "Hide code" : "Show code"}</Text>
      </Pressable>
      <View style={s.pad}>
        {["1", "2", "3", "4", "5", "6", "7", "8", "9", "", "0", "del"].map((k, i) =>
          k === "" ? (
            <View key={i} style={s.key} />
          ) : (
            <Pressable
              key={i}
              accessibilityRole="button"
              accessibilityLabel={k === "del" ? "Delete" : k}
              onPress={() => press(k)}
              style={({ pressed }) => [s.key, s.keyOn, pressed && { backgroundColor: color.line }]}
            >
              <Text style={s.keyText}>{k === "del" ? "⌫" : k}</Text>
            </Pressable>
          ),
        )}
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  slots: { flexDirection: "row", justifyContent: "center", gap: 18 },
  group: { flexDirection: "row", gap: 8 },
  slot: { width: 44, height: 56, borderRadius: radius.field, borderWidth: 1.5, borderColor: color.line, backgroundColor: color.card, alignItems: "center", justifyContent: "center" },
  slotNext: { borderColor: color.ink },
  digit: { fontSize: 26, fontWeight: "600", color: color.ink, fontVariant: ["tabular-nums"] },
  pad: { flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between", marginTop: 16, rowGap: 10 },
  key: { width: "31.5%", height: 60, borderRadius: radius.field, alignItems: "center", justifyContent: "center" },
  keyOn: { backgroundColor: color.well },
  keyText: { fontSize: 26, fontWeight: "500", color: color.ink, fontVariant: ["tabular-nums"] },
});
