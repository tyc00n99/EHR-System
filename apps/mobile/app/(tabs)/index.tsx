import { useState } from "react";
import { Alert, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useRouter } from "expo-router";
import { useQuery } from "@tanstack/react-query";
import { api, ApiError } from "@/lib/api";
import { fmtDistance, fmtTime, metersBetween } from "@/lib/format";
import { punchFix, useLiveGps, type GpsState } from "@/lib/location";
import { useSession } from "@/lib/session";
import { clockIn } from "@/lib/shift";
import { useSync } from "@/lib/sync";
import { color, figures, type } from "@/lib/theme";
import type { Client, Service, Shift, Today } from "@/lib/types";
import { useActiveVisit } from "@/lib/use-active-visit";
import { OfflineBanner } from "@/components/offline-banner";
import { TimerPill } from "@/components/timer-pill";
import { Button, Card, Dot, Empty, Pill, SectionLabel } from "@/components/ui";

/** Today and tomorrow, in time order, with the visit in progress pinned on top and 1-tap Clock In. */
export default function TodayScreen() {
  const router = useRouter();
  const { profile, signOut } = useSession();
  const { waiting } = useSync();
  const q = useQuery({ queryKey: ["today"], queryFn: api.today, refetchInterval: 60_000 });
  const today = q.data;
  const { visit } = useActiveVisit(today);
  const gps = useLiveGps(!visit);
  const [starting, setStarting] = useState<string | null>(null);

  const start = async (client: Client, service: Service) => {
    if (visit) return router.push("/visit/current");
    setStarting(`${client.personId}:${service.agreementId}`);
    try {
      const tappedAt = new Date();
      await clockIn(client, service, await punchFix(gps), tappedAt);
      router.push("/visit/current");
    } catch {
      Alert.alert("Could not clock in", "Try again. If it keeps failing, call the office.");
    } finally {
      setStarting(null);
    }
  };

  const confirmSignOut = () => {
    Alert.alert(
      "Sign out?",
      waiting > 0 ? `${waiting} record${waiting === 1 ? " has" : "s have"} not reached the agency yet. Signing out deletes ${waiting === 1 ? "it" : "them"} from this phone.` : "You will need your password to sign in again.",
      [{ text: "Cancel", style: "cancel" }, { text: "Sign out", style: "destructive", onPress: () => void signOut() }],
    );
  };

  const byDay = (day: string | undefined) => (today?.shifts ?? []).filter((s) => day && new Date(s.startAt).toLocaleDateString("en-CA", { timeZone: "America/Chicago" }) === day);
  const todays = byDay(today?.today);
  const tomorrows = byDay(today?.tomorrow);

  return (
    <SafeAreaView edges={["top"]} style={{ flex: 1, backgroundColor: color.cream }}>
      <ScrollView contentContainerStyle={{ padding: 20, paddingBottom: 48 }} refreshControl={<RefreshControl refreshing={q.isRefetching} onRefresh={() => void q.refetch()} />}>
        <View style={s.head}>
          <View style={{ flex: 1 }}>
            <Text style={type.small}>{new Date().toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "America/Chicago" })}</Text>
            <Text style={[type.title, { marginTop: 2 }]}>Hi{profile ? `, ${profile.firstName}` : ""}</Text>
          </View>
          <Pressable accessibilityRole="button" onPress={confirmSignOut} hitSlop={10}>
            <Text style={{ color: color.muted, fontWeight: "600" }}>Sign out</Text>
          </Pressable>
        </View>

        <OfflineBanner />

        {visit ? (
          <View style={{ marginBottom: 8 }}>
            <TimerPill since={visit.clockInAt} label={visit.clientName} onPress={() => router.push("/visit/current")} />
          </View>
        ) : (
          <Readiness gps={gps} />
        )}

        {q.isError && !today ? (
          <Empty title="Could not load your day" body={q.error instanceof ApiError && q.error.offline ? "No connection. Pull down to try again." : "Pull down to try again."} />
        ) : null}

        <SectionLabel>Today</SectionLabel>
        {today && todays.length === 0 ? <Empty title="No visits scheduled today" body="You can still clock in with any of your clients below." /> : null}
        <View style={{ gap: 12 }}>
          {todays.map((sh) => (
            <ShiftCard key={sh.shiftId} shift={sh} today={today!} gps={gps} busy={starting} canStart={!visit} onStart={start} />
          ))}
        </View>

        {tomorrows.length > 0 ? (
          <>
            <SectionLabel>Tomorrow</SectionLabel>
            <View style={{ gap: 12 }}>
              {tomorrows.map((sh) => <ShiftCard key={sh.shiftId} shift={sh} today={today!} gps={gps} busy={null} canStart={false} onStart={start} />)}
            </View>
          </>
        ) : null}

        {today && today.clients.length > 0 && !visit ? (
          <>
            <SectionLabel>Your clients</SectionLabel>
            <View style={{ gap: 12 }}>
              {today.clients.map((c) => (
                <Card key={c.personId}>
                  <Text style={type.heading}>{c.name}</Text>
                  <Proximity client={c} gps={gps} geofence={today.geofenceMeters} />
                  {!c.oriented ? (
                    <Text style={[type.small, { color: color.warn, marginTop: 8 }]}>Not oriented to {c.firstName} yet. Ask the office before your first visit.</Text>
                  ) : (
                    <View style={{ gap: 8, marginTop: 12 }}>
                      {c.services.map((sv) => (
                        <Button key={sv.agreementId} tone="secondary" label={`Clock in: ${sv.label}`} busy={starting === `${c.personId}:${sv.agreementId}`} onPress={() => void start(c, sv)} />
                      ))}
                      {c.services.length === 0 ? <Text style={type.small}>No active authorization. Call the office.</Text> : null}
                    </View>
                  )}
                </Card>
              ))}
            </View>
          </>
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
}

function Readiness({ gps }: { gps: GpsState }) {
  const line =
    gps.status === "fix" ? { tone: "ok" as const, text: `GPS ready, accurate to ${Math.round((gps.gps.accuracy ?? 0) * 3.28)} ft` }
    : gps.status === "denied" ? { tone: "warn" as const, text: "Location is off. You can still clock in; the office will see the visit without GPS." }
    : { tone: "muted" as const, text: "Finding your location" };
  return (
    <View style={s.ready}>
      <Dot tone={line.tone} />
      <Text style={[type.small, { flex: 1, color: color.ink }]}>{line.text}</Text>
    </View>
  );
}

function Proximity({ client, gps, geofence }: { client: Client; gps: GpsState; geofence: number }) {
  const loc = client.location;
  if (!loc) return null;
  const where = loc.address ?? loc.label;
  if (gps.status !== "fix" || loc.lat == null || loc.lng == null) return <Text style={[type.small, { marginTop: 4 }]}>{where}</Text>;
  const d = metersBetween(gps.gps, { lat: loc.lat, lng: loc.lng });
  const inside = d <= geofence;
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 8, marginTop: 6 }}>
      <Dot tone={inside ? "ok" : "warn"} />
      <Text style={[type.small, figures, { flex: 1 }]} numberOfLines={2}>
        {inside ? `At ${loc.label.toLowerCase()}` : `${fmtDistance(d)} from ${loc.label.toLowerCase()}`}
      </Text>
    </View>
  );
}

function ShiftCard({ shift, today, gps, busy, canStart, onStart }: {
  shift: Shift; today: Today; gps: GpsState; busy: string | null; canStart: boolean; onStart: (c: Client, s: Service) => void;
}) {
  const client = today.clients.find((c) => c.personId === shift.personId);
  const service = client?.services.find((s) => s.agreementId === shift.agreementId);
  const late = shift.status === "scheduled" && new Date(shift.startAt).getTime() < Date.now();
  const status =
    shift.status === "completed" ? <Pill label="Done" tone="ok" />
    : shift.status === "in_progress" ? <Pill label="In progress" tone="clay" />
    : shift.status === "cancelled" ? <Pill label="Cancelled" />
    : late ? <Pill label="Starts now" tone="warn" /> : null;
  return (
    <Card>
      <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 12 }}>
        <View style={{ width: 74 }}>
          <Text style={[type.body, figures, { fontWeight: "600" }]}>{fmtTime(shift.startAt)}</Text>
          <Text style={[type.small, figures]}>{fmtTime(shift.endAt)}</Text>
        </View>
        <View style={{ flex: 1 }}>
          <Text style={type.heading}>{shift.clientName}</Text>
          <Text style={type.small}>{shift.serviceLabel}</Text>
          {service ? <Text style={[type.small, figures]}>{service.unitsLeft} units left on the authorization</Text> : null}
          {client ? <Proximity client={client} gps={gps} geofence={today.geofenceMeters} /> : null}
        </View>
        {status}
      </View>
      {canStart && shift.status === "scheduled" && client && service ? (
        <View style={{ marginTop: 14 }}>
          {client.oriented ? (
            <Button label="Clock in" big busy={busy === `${client.personId}:${service.agreementId}`} onPress={() => onStart(client, service)} />
          ) : (
            <Text style={[type.small, { color: color.warn }]}>Not oriented to {client.firstName} yet. Call the office.</Text>
          )}
        </View>
      ) : null}
    </Card>
  );
}

const s = StyleSheet.create({
  head: { flexDirection: "row", alignItems: "flex-end", marginBottom: 16 },
  ready: { flexDirection: "row", alignItems: "center", gap: 10, backgroundColor: color.card, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 12, borderWidth: 1, borderColor: color.line },
});
