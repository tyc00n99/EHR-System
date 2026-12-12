"use client";

import Link from "next/link";
import { useTransition } from "react";
import { toast } from "sonner";
import { Badge, Button } from "@/components/kit";
import { fmtDateTime } from "@/lib/format";
import type { PayrollConnectionCard } from "@/db/payroll-queries";
import { SyncRosterButton } from "../reports/payroll/close-controls";
import { disconnectPayrollAccount } from "./pay-actions";

const ENV_LABEL: Record<string, string> = { sandbox: "Sandbox", demo: "Demo", production: "Production" };

function StatusBadge({ card }: { card: PayrollConnectionCard }) {
  if (card.status === "not_configured") return <Badge>Not configured</Badge>;
  if (card.status === "needs_reauth") return <Badge tone="warn">Reconnect needed</Badge>;
  if (card.status === "ready") return <Badge>Ready to connect</Badge>;
  const env = card.connectedEnvironment ?? card.environment;
  return <Badge tone="ok">{env === "production" ? "Connected" : `Connected (${ENV_LABEL[env] ?? env})`}</Badge>;
}

function ProviderCard({ card }: { card: PayrollConnectionCard }) {
  const [pending, start] = useTransition();
  const live = card.status === "connected" || card.status === "needs_reauth";
  const disconnect = () => {
    if (!confirm(`Disconnect ${card.label}? EVVora asks ${card.label} to revoke its access and deletes the saved tokens. You can connect again at any time.`)) return;
    start(async () => {
      const r = await disconnectPayrollAccount(card.provider);
      if (r.ok) toast.success(r.message ?? "Disconnected.");
      else toast.error(r.error ?? "Could not disconnect.");
    });
  };
  return (
    <div className="rounded-xl bg-panel p-4">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <div className="text-[15px] font-semibold text-text-strong">{card.label}</div>
        <StatusBadge card={card} />
      </div>
      <div className="mt-2 space-y-0.5 text-[13px] text-muted-foreground">
        {live && card.companyName && <div>Company: <span className="text-text">{card.companyName}</span></div>}
        {card.roster && <div>Roster matched: <span className="text-text [font-variant-numeric:tabular-nums]">{card.roster.synced ? `${card.roster.matched} of ${card.roster.total} caregivers` : "Not synced yet"}</span></div>}
        {card.lastError && <div className="text-warn">Last error: {card.lastError}</div>}
        {live && <div>Last sync: <span className="text-text">{card.lastSyncedAt ? fmtDateTime(card.lastSyncedAt) : "Not synced yet"}</span></div>}
        {card.status === "needs_reauth" && <div className="text-warn">The connection expired or was revoked. Connect it again to keep syncing.</div>}
        {card.status === "not_configured" && <div>{card.envHint}</div>}
        {card.status === "ready" && <div>Keys point at {ENV_LABEL[card.environment]}.</div>}
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        {card.status === "not_configured" ? (
          <Button disabled title={card.envHint}>Connect</Button>
        ) : card.status !== "connected" ? (
          // A plain link: the connect route redirects to the provider, which a fetch cannot follow.
          <a href={`/api/integrations/${card.provider}/connect`} className="inline-flex h-8 items-center justify-center rounded-[var(--radius-btn)] bg-primary px-3.5 text-[13px] font-medium text-primary-foreground transition-colors hover:bg-primary-hover">
            {card.status === "needs_reauth" ? "Reconnect" : "Connect"}
          </a>
        ) : null}
        {card.provider === "quickbooks" && card.status === "connected" && (
          <>
            <Link href="/reports/payroll?provider=quickbooks" className="inline-flex h-8 items-center justify-center rounded-[var(--radius-btn)] bg-primary px-3.5 text-[13px] font-medium text-primary-foreground transition-colors hover:bg-primary-hover">Push hours</Link>
            <SyncRosterButton label="Sync employees" className="inline-flex h-8 items-center gap-1.5 rounded-[var(--radius-btn)] bg-white px-3.5 text-[13px] font-medium text-text shadow-[0_0_0_1px_rgba(15,23,42,0.12)] transition-colors hover:bg-panel disabled:opacity-50" />
          </>
        )}
        {live && (
          <Button variant="outline" onClick={disconnect} disabled={pending}>{pending ? "Disconnecting…" : "Disconnect & revoke"}</Button>
        )}
      </div>
    </div>
  );
}

export function ConnectedPayrollAccounts({ cards }: { cards: PayrollConnectionCard[] }) {
  return (
    <div>
      <div className="grid gap-3 sm:grid-cols-2">
        {cards.map((c) => <ProviderCard key={c.provider} card={c} />)}
      </div>
      <p className="mt-3 text-[13px] text-muted-foreground">Only verified staff hours and employee IDs are synced. Client names, Medicaid IDs, and service notes never leave EVVora.</p>
      <p className="mt-1.5 text-[13px] text-muted-foreground">
        Trouble connecting or syncing? Email <a href="mailto:support@evvorahealth.com" className="font-medium text-clay-text underline-offset-2 hover:underline">support@evvorahealth.com</a>.
      </p>
    </div>
  );
}
