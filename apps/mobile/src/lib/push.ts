import { Platform } from "react-native";
import Constants from "expo-constants";
import * as Device from "expo-device";
import * as Notifications from "expo-notifications";
import { api } from "./api";

/**
 * Push carries only "New open shift available" or "Shift starting in 15 minutes", never a client's
 * name, address or anything clinical: the lock screen is not a private place. The server enforces
 * this too (src/lib/mobile/push-payload.ts).
 */

Notifications.setNotificationHandler({
  handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false }),
});

let registered: string | null = null;

export function lastPushToken(): string | null {
  return registered;
}

export async function registerForPush(): Promise<void> {
  if (!Device.isDevice) return;
  try {
    if (Platform.OS === "android") {
      await Notifications.setNotificationChannelAsync("shifts", { name: "Shifts", importance: Notifications.AndroidImportance.HIGH });
    }
    let { status } = await Notifications.getPermissionsAsync();
    if (status !== "granted") status = (await Notifications.requestPermissionsAsync()).status;
    if (status !== "granted") return;
    const projectId = (Constants.expoConfig?.extra as { eas?: { projectId?: string } } | undefined)?.eas?.projectId ?? Constants.easConfig?.projectId;
    const { data } = await Notifications.getExpoPushTokenAsync(projectId ? { projectId } : undefined);
    await api.pushToken(data, Platform.OS === "ios" ? "ios" : "android");
    registered = data;
  } catch {
    // Push is a convenience: the Today and Open shifts tabs show the same thing on refresh.
  }
}

/** Where a tapped notification should land. The payload names only a screen. */
export function screenFor(response: Notifications.NotificationResponse): "/open-shifts" | "/" {
  const screen = (response.notification.request.content.data as { screen?: string } | undefined)?.screen;
  return screen === "open-shifts" ? "/open-shifts" : "/";
}
