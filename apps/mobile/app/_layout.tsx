import { useEffect } from "react";
import { ActivityIndicator, View } from "react-native";
import { Stack, useRouter } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import * as Notifications from "expo-notifications";
import { ApiError } from "@/lib/api";
import { screenFor } from "@/lib/push";
import { noteActivity, SessionProvider, useSession } from "@/lib/session";
import { SyncProvider } from "@/lib/sync";
import { color } from "@/lib/theme";

// The query cache lives in memory only: client details are PHI and are never written to disk in the clear.
const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      gcTime: 12 * 60 * 60_000,
      retry: (n, e) => n < 2 && !(e instanceof ApiError && e.status >= 400 && e.status < 500),
      networkMode: "offlineFirst",
    },
  },
});

function Gate() {
  const { status } = useSession();
  const router = useRouter();
  const lastResponse = Notifications.useLastNotificationResponse();

  useEffect(() => {
    if (status === "ready" && lastResponse) router.navigate(screenFor(lastResponse));
  }, [status, lastResponse, router]);

  if (status === "loading") {
    return (
      <View style={{ flex: 1, alignItems: "center", justifyContent: "center", backgroundColor: color.cream }}>
        <ActivityIndicator color={color.ink} />
      </View>
    );
  }
  return (
    <SyncProvider enabled={status === "ready"}>
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: color.cream } }}>
        <Stack.Protected guard={status === "signed_out"}>
          <Stack.Screen name="sign-in" />
        </Stack.Protected>
        <Stack.Protected guard={status === "locked"}>
          <Stack.Screen name="unlock" options={{ gestureEnabled: false }} />
        </Stack.Protected>
        <Stack.Protected guard={status === "ready"}>
          <Stack.Screen name="(tabs)" />
          <Stack.Screen name="visit/[id]" options={{ presentation: "card" }} />
        </Stack.Protected>
      </Stack>
    </SyncProvider>
  );
}

export default function RootLayout() {
  return (
    <SafeAreaProvider>
      {/* Every touch counts as activity for the 2-hour idle lock; it never takes the touch. */}
      <View style={{ flex: 1 }} onStartShouldSetResponderCapture={() => { noteActivity(); return false; }}>
        <QueryClientProvider client={queryClient}>
          <SessionProvider>
            <StatusBar style="dark" />
            <Gate />
          </SessionProvider>
        </QueryClientProvider>
      </View>
    </SafeAreaProvider>
  );
}
