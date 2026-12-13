import type { TextStyle } from "react-native";

/** EVVora's phone palette: Warm Cream ground, Espresso actions and ink, Terracotta for "where you are". */
export const color = {
  cream: "#FAF9F7",
  card: "#FFFFFF",
  well: "#F2F0EC",
  line: "#E6E2DC",
  ink: "#231F1D",
  muted: "#68625A",
  hint: "#8C857D",
  espresso: "#231F1D",
  espressoPressed: "#352F2C",
  clay: "#B85A3F",
  clayText: "#8F3F29",
  claySoft: "#FDF2EE",
  ok: "#2F6B4F",
  okSoft: "#EBF4EF",
  warn: "#9A5B13",
  warnSoft: "#FCF6EC",
  danger: "#A62B2B",
  dangerSoft: "#FBF1F1",
  white: "#FFFFFF",
} as const;

/** Figures (times, hours, units, codes) always line up. */
export const figures: TextStyle = { fontVariant: ["tabular-nums"] };

export const radius = { card: 16, field: 12, pill: 999 } as const;

export const type = {
  title: { fontSize: 28, lineHeight: 34, fontWeight: "600", color: color.ink, letterSpacing: -0.4 } as TextStyle,
  heading: { fontSize: 18, lineHeight: 24, fontWeight: "600", color: color.ink } as TextStyle,
  body: { fontSize: 16, lineHeight: 22, color: color.ink } as TextStyle,
  small: { fontSize: 14, lineHeight: 19, color: color.muted } as TextStyle,
  label: { fontSize: 13, lineHeight: 17, fontWeight: "600", color: color.muted, letterSpacing: 0.4, textTransform: "uppercase" } as TextStyle,
};

export const shadow = {
  shadowColor: "#231F1D",
  shadowOpacity: 0.06,
  shadowRadius: 10,
  shadowOffset: { width: 0, height: 2 },
  elevation: 2,
} as const;
