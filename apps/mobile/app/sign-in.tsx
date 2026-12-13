import { useState } from "react";
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { ApiError } from "@/lib/api";
import { useSession } from "@/lib/session";
import { color, radius, type } from "@/lib/theme";
import { Button, Card } from "@/components/ui";

/** Email or username and password; a two-step code when the agency requires one. */
export default function SignIn() {
  const { signIn, verifyTwoStep } = useSession();
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [challenge, setChallenge] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      if (challenge) await verifyTwoStep(challenge, code.trim());
      else {
        const r = await signIn(identifier.trim(), password);
        if (r) setChallenge(r.twoStep);
      }
    } catch (e) {
      setError(e instanceof ApiError ? (e.offline ? "No connection. Signing in needs the internet once per shift." : e.message) : "Could not sign in. Try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: color.cream }}>
      <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={{ flex: 1 }}>
        <ScrollView contentContainerStyle={s.wrap} keyboardShouldPersistTaps="handled">
          <Text style={s.brand}>EVVora</Text>
          <Text style={[type.title, { marginTop: 28 }]}>{challenge ? "Enter your code" : "Start your shift"}</Text>
          <Text style={[type.small, { marginTop: 6 }]}>
            {challenge ? "Open your authenticator app and type the 6-digit code." : "Sign in with the email or username your agency gave you."}
          </Text>
          <Card style={{ marginTop: 24, gap: 14 }}>
            {challenge ? (
              <Field label="Code" value={code} onChangeText={setCode} keyboardType="number-pad" autoComplete="one-time-code" textContentType="oneTimeCode" maxLength={8} autoFocus />
            ) : (
              <>
                <Field label="Email or username" value={identifier} onChangeText={setIdentifier} autoCapitalize="none" autoComplete="username" textContentType="username" keyboardType="email-address" />
                <Field label="Password" value={password} onChangeText={setPassword} secureTextEntry autoComplete="current-password" textContentType="password" onSubmitEditing={submit} />
              </>
            )}
            {error ? <Text style={{ color: color.danger, fontSize: 15 }}>{error}</Text> : null}
            <Button label={challenge ? "Verify" : "Sign in"} onPress={submit} busy={busy} disabled={challenge ? code.trim().length < 6 : !identifier || !password} big />
            {challenge ? <Button tone="quiet" label="Back" onPress={() => { setChallenge(null); setCode(""); }} /> : null}
          </Card>
          <Text style={[type.small, { marginTop: 20, textAlign: "center" }]}>Forgot your password? Ask your office to reset it.</Text>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

function Field({ label, ...rest }: { label: string } & React.ComponentProps<typeof TextInput>) {
  return (
    <View style={{ gap: 6 }}>
      <Text style={type.label}>{label}</Text>
      <TextInput {...rest} placeholderTextColor={color.hint} style={s.input} />
    </View>
  );
}

const s = StyleSheet.create({
  wrap: { padding: 24, paddingTop: 48, flexGrow: 1 },
  brand: { fontSize: 22, fontWeight: "700", color: color.clay, letterSpacing: 1 },
  input: { minHeight: 50, borderRadius: radius.field, borderWidth: 1, borderColor: color.line, paddingHorizontal: 14, fontSize: 17, color: color.ink, backgroundColor: color.card },
});
