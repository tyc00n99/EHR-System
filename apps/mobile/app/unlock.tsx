import { useCallback, useEffect, useState } from "react";
import { Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useSession } from "@/lib/session";
import { color, type } from "@/lib/theme";
import { Button } from "@/components/ui";

/** The shift is still open; Face ID or Touch ID lets the caregiver back in without the password. */
export default function Unlock() {
  const { profile, faceId, unlock, switchToPassword } = useSession();
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  const go = useCallback(async () => {
    setBusy(true);
    setNote(null);
    const r = await unlock();
    if (r === "cancelled") setNote("Face ID did not unlock. Try again, or sign in with your password.");
    setBusy(false);
  }, [unlock]);

  useEffect(() => {
    if (faceId) void go();
  }, [faceId, go]);

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: color.cream, padding: 24, justifyContent: "center" }}>
      <View style={{ alignItems: "center", marginBottom: 32 }}>
        <View style={{ width: 72, height: 72, borderRadius: 36, backgroundColor: color.claySoft, alignItems: "center", justifyContent: "center" }}>
          <Text style={{ fontSize: 28, fontWeight: "600", color: color.clayText }}>{profile ? profile.firstName[0] : "E"}</Text>
        </View>
        <Text style={[type.title, { marginTop: 16, textAlign: "center" }]}>Welcome back{profile ? `, ${profile.firstName}` : ""}</Text>
        <Text style={[type.small, { marginTop: 6, textAlign: "center" }]}>
          {faceId ? "Your shift is locked. Unlock it to keep working." : "Your shift is locked. Sign in with your password to keep working."}
        </Text>
        {profile ? <Text style={[type.small, { marginTop: 2 }]}>{profile.organizationName}</Text> : null}
      </View>
      {note ? <Text style={{ color: color.danger, textAlign: "center", marginBottom: 12 }}>{note}</Text> : null}
      <View style={{ gap: 10 }}>
        {faceId ? <Button label="Unlock with Face ID" onPress={go} busy={busy} big /> : null}
        <Button tone={faceId ? "quiet" : "primary"} big={!faceId} label="Sign in with password" onPress={() => void switchToPassword()} />
      </View>
    </SafeAreaView>
  );
}
