"use client";

import { useTransition } from "react";
import { toast } from "sonner";
import { Button } from "@/components/kit";
import { openBillingPortal } from "./billing-actions";

export function PortalButton() {
  const [pending, start] = useTransition();
  return (
    <Button
      disabled={pending}
      onClick={() =>
        start(async () => {
          const r = await openBillingPortal();
          if (r.ok) window.location.assign(r.url);
          else toast.error(r.message);
        })
      }
    >
      {pending ? "Opening…" : "Manage payment method & invoices"}
    </Button>
  );
}
