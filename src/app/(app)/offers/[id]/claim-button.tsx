"use client";

import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { toast } from "sonner";
import { Button } from "@/components/kit";
import { claimBroadcastOffer } from "../../scheduling/actions";

export function ClaimButton({ offerId }: { offerId: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <Button
      className="h-11 w-full text-[15px]"
      disabled={pending}
      onClick={() => start(async () => {
        const r = await claimBroadcastOffer(offerId);
        (r.ok ? toast.success : toast.error)(r.message);
        router.refresh();
      })}
    >
      {pending ? "Claiming…" : "Claim this shift"}
    </Button>
  );
}
