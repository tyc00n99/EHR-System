import { useState } from "react";
import { Alert, RefreshControl, ScrollView, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, ApiError } from "@/lib/api";
import { fmtDay, fmtHours, fmtTime } from "@/lib/format";
import { color, figures, type } from "@/lib/theme";
import type { OpenShift } from "@/lib/types";
import { OfflineBanner } from "@/components/offline-banner";
import { Button, Card, Empty } from "@/components/ui";
import { VoraMarkNative, type VoraNativeState } from "@/components/VoraMarkNative";

/**
 * Shifts the office offered to this caregiver. First claim wins; the agency refuses one the caregiver
 * is not oriented for, that clashes with another shift, or that would pass 40 hours that week.
 */
export default function OpenShifts() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["open-shifts"], queryFn: api.openShifts, refetchInterval: 60_000 });
  const [errors, setErrors] = useState<Record<string, string>>({});
  // The Vora mark beside the title follows a claim: thinking while the agency checks it, complete
  // when it is yours, review when it was refused.
  const [outcome, setOutcome] = useState<VoraNativeState>("idle");
  const claim = useMutation({
    mutationFn: (shiftId: string) => api.claim(shiftId),
    onSuccess: (_d, shiftId) => {
      setErrors((e) => ({ ...e, [shiftId]: "" }));
      setOutcome("complete");
      setTimeout(() => setOutcome("idle"), 1600);
      Alert.alert("The shift is yours", "It is on your Today list now.");
      void qc.invalidateQueries({ queryKey: ["open-shifts"] });
      void qc.invalidateQueries({ queryKey: ["today"] });
    },
    onError: (e, shiftId) => {
      setOutcome("review");
      setErrors((x) => ({ ...x, [shiftId]: e instanceof ApiError ? (e.offline ? "No connection. Claiming needs the internet." : e.message) : "Could not claim. Try again." }));
      if (e instanceof ApiError && (e.code === "TAKEN" || e.code === "CLOSED")) void qc.invalidateQueries({ queryKey: ["open-shifts"] });
    },
  });
  const shifts = q.data?.shifts ?? [];

  return (
    <SafeAreaView edges={["top"]} style={{ flex: 1, backgroundColor: color.cream }}>
      <ScrollView contentContainerStyle={{ padding: 20, paddingBottom: 48 }} refreshControl={<RefreshControl refreshing={q.isRefetching} onRefresh={() => void q.refetch()} />}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 10, marginBottom: 4 }}>
          <Text style={type.title}>Open shifts</Text>
          <VoraMarkNative size={24} state={claim.isPending ? "thinking" : outcome} accessibilityLabel={claim.isPending ? "Checking your claim" : undefined} />
        </View>
        <Text style={[type.small, { marginBottom: 16 }]}>Shifts the office offered you. The first person to claim one gets it.</Text>
        <OfflineBanner />
        {q.isLoading ? null : shifts.length === 0 ? (
          <Empty title="No open shifts right now" body="You will get a notification when the office offers one." />
        ) : (
          <View style={{ gap: 12 }}>
            {shifts.map((sh: OpenShift) => (
              <Card key={sh.offerId}>
                <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start" }}>
                  <View style={{ flex: 1 }}>
                    <Text style={[type.small, { color: color.clayText, fontWeight: "600" }]}>{fmtDay(sh.startAt)}</Text>
                    <Text style={[type.heading, figures, { marginTop: 2 }]}>{fmtTime(sh.startAt)} to {fmtTime(sh.endAt)}</Text>
                    <Text style={[type.body, { marginTop: 4 }]}>{sh.clientName}{sh.city ? `, ${sh.city}` : ""}</Text>
                    <Text style={type.small}>{sh.serviceLabel}</Text>
                  </View>
                  <Text style={[type.body, figures, { fontWeight: "600" }]}>{fmtHours(sh.hours)}</Text>
                </View>
                {errors[sh.shiftId] ? <Text style={{ color: color.danger, marginTop: 10 }}>{errors[sh.shiftId]}</Text> : null}
                <View style={{ marginTop: 14 }}>
                  <Button label="Claim shift" busy={claim.isPending && claim.variables === sh.shiftId} disabled={claim.isPending} onPress={() => claim.mutate(sh.shiftId)} />
                </View>
              </Card>
            ))}
          </View>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}
