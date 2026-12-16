import { DetailSkeleton } from "@/components/directory/states";

/**
 * Opening a record cold: the skeleton waits 220ms before it fades in (.route-skeleton), so a record
 * that arrives quickly never flashes one. Lists have no loading.tsx at all: switching between them
 * keeps the outgoing page, dimmed, until the next one is ready (src/components/nav-pending.tsx).
 */
export default function ClientDetailLoading() {
  return <div className="route-skeleton flex min-h-0 flex-1 flex-col"><DetailSkeleton /></div>;
}
