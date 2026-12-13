import { useEffect, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { fmtElapsed } from "@/lib/format";
import { color, radius } from "@/lib/theme";

/** The running clock for the visit in progress. */
export function TimerPill({ since, label, onPress }: { since: string; label: string; onPress?: () => void }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={`Visit with ${label} in progress`} onPress={onPress} style={({ pressed }) => [s.pill, pressed && { opacity: 0.85 }]}>
      <View style={s.live} />
      <Text style={s.who} numberOfLines={1}>{label}</Text>
      <Text style={s.time}>{fmtElapsed(now - new Date(since).getTime())}</Text>
    </Pressable>
  );
}

const s = StyleSheet.create({
  pill: { flexDirection: "row", alignItems: "center", gap: 10, backgroundColor: color.espresso, borderRadius: radius.pill, paddingVertical: 12, paddingHorizontal: 18 },
  live: { width: 8, height: 8, borderRadius: 4, backgroundColor: "#E58E73" },
  who: { color: color.white, fontSize: 15, fontWeight: "600", flex: 1 },
  time: { color: color.white, fontSize: 17, fontWeight: "600", fontVariant: ["tabular-nums"] },
});
