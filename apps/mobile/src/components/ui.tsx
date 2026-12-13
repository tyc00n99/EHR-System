import type { ReactNode } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from "react-native";
import * as Haptics from "expo-haptics";
import { color, radius, shadow, type } from "@/lib/theme";

export function Card({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  return <View style={[s.card, style]}>{children}</View>;
}

type Tone = "primary" | "secondary" | "quiet" | "danger";

export function Button({ label, onPress, tone = "primary", busy, disabled, big, accessibilityHint }: {
  label: string;
  onPress: () => void;
  tone?: Tone;
  busy?: boolean;
  disabled?: boolean;
  big?: boolean;
  accessibilityHint?: string;
}) {
  const off = disabled || busy;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: !!off, busy: !!busy }}
      accessibilityHint={accessibilityHint}
      disabled={off}
      onPress={() => {
        void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
        onPress();
      }}
      style={({ pressed }) => [
        s.btn,
        big && s.btnBig,
        tone === "primary" && { backgroundColor: pressed ? color.espressoPressed : color.espresso },
        tone === "secondary" && { backgroundColor: pressed ? color.well : color.card, borderWidth: 1, borderColor: color.line },
        tone === "quiet" && { backgroundColor: pressed ? color.well : "transparent" },
        tone === "danger" && { backgroundColor: pressed ? "#8E2424" : color.danger },
        off && { opacity: 0.5 },
        pressed && { transform: [{ scale: 0.98 }] },
      ]}
    >
      {busy ? (
        <ActivityIndicator color={tone === "primary" || tone === "danger" ? color.white : color.ink} />
      ) : (
        <Text style={[s.btnText, big && { fontSize: 18 }, { color: tone === "primary" || tone === "danger" ? color.white : color.ink }]}>{label}</Text>
      )}
    </Pressable>
  );
}

export function Pill({ label, tone = "neutral" }: { label: string; tone?: "neutral" | "ok" | "warn" | "danger" | "clay" }) {
  const bg = { neutral: color.well, ok: color.okSoft, warn: color.warnSoft, danger: color.dangerSoft, clay: color.claySoft }[tone];
  const fg = { neutral: color.muted, ok: color.ok, warn: color.warn, danger: color.danger, clay: color.clayText }[tone];
  return (
    <View style={[s.pill, { backgroundColor: bg }]}>
      <Text style={[s.pillText, { color: fg }]}>{label}</Text>
    </View>
  );
}

export function Dot({ tone }: { tone: "ok" | "warn" | "danger" | "muted" }) {
  const bg = { ok: color.ok, warn: color.warn, danger: color.danger, muted: color.hint }[tone];
  return <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: bg }} />;
}

export function SectionLabel({ children }: { children: string }) {
  return <Text style={[type.label, { marginTop: 24, marginBottom: 10 }]}>{children}</Text>;
}

export function Empty({ title, body }: { title: string; body?: string }) {
  return (
    <Card style={{ alignItems: "center", paddingVertical: 28 }}>
      <Text style={type.heading}>{title}</Text>
      {body ? <Text style={[type.small, { textAlign: "center", marginTop: 6 }]}>{body}</Text> : null}
    </Card>
  );
}

const s = StyleSheet.create({
  card: { backgroundColor: color.card, borderRadius: radius.card, padding: 16, ...shadow },
  btn: { minHeight: 48, borderRadius: radius.pill, paddingHorizontal: 20, alignItems: "center", justifyContent: "center" },
  btnBig: { minHeight: 58 },
  btnText: { fontSize: 16, fontWeight: "600" },
  pill: { borderRadius: radius.pill, paddingHorizontal: 10, paddingVertical: 4, alignSelf: "flex-start" },
  pillText: { fontSize: 13, fontWeight: "600" },
});
