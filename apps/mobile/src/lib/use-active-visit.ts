import { useEffect, useState } from "react";
import { subscribeQueue } from "./offline-queue";
import { getActiveVisit, setActiveVisit, type ActiveVisit } from "./shift";
import type { Today } from "./types";

/**
 * The visit in progress: the phone's own record first (it knows about offline clock-ins the agency
 * has not seen yet), otherwise the open visit the agency reports (a clock-in from the web, or a
 * reinstalled phone), which is then kept on the phone too.
 */
export function useActiveVisit(today: Today | undefined): { visit: ActiveVisit | null; ready: boolean } {
  const [visit, setVisit] = useState<ActiveVisit | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const load = () => getActiveVisit().then((v) => { setVisit(v); setReady(true); }).catch(() => setReady(true));
    load();
    return subscribeQueue(load);
  }, []);

  const server = today?.openVisit ?? null;
  useEffect(() => {
    if (!ready || visit || !server) return;
    const client = today?.clients.find((c) => c.personId === server.personId);
    const service = client?.services.find((s) => s.serviceCode === server.serviceCode) ?? client?.services[0];
    void setActiveVisit({
      clockInEventId: null,
      visitId: server.visitId,
      personId: server.personId,
      clientName: server.clientName,
      firstName: client?.firstName ?? server.clientName.split(" ")[0],
      agreementId: service?.agreementId ?? "",
      serviceCode: server.serviceCode,
      serviceLabel: service?.label ?? server.serviceCode,
      clockInAt: server.clockInAt,
      tasks: client?.tasks ?? [],
    });
  }, [ready, visit, server, today]);

  return { visit, ready };
}
