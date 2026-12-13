import { Tabs } from "expo-router";
import { Text, type ColorValue } from "react-native";
import { color } from "@/lib/theme";

const glyph = (g: string) => ({ color: c }: { color: ColorValue }) => <Text style={{ color: c, fontSize: 20 }}>{g}</Text>;

export default function TabsLayout() {
  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: color.clay,
        tabBarInactiveTintColor: color.muted,
        tabBarStyle: { backgroundColor: color.card, borderTopColor: color.line },
        tabBarLabelStyle: { fontSize: 12, fontWeight: "600" },
      }}
    >
      <Tabs.Screen name="index" options={{ title: "Today", tabBarIcon: glyph("◷") }} />
      <Tabs.Screen name="open-shifts" options={{ title: "Open shifts", tabBarIcon: glyph("＋") }} />
    </Tabs>
  );
}
