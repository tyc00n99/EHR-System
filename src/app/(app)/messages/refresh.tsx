"use client";

/**
 * Who re-reads the conversation after a write. On the Messages page that is the page itself
 * (`router.refresh`); inside the floating sheet, which no page renders, it is the sheet's own
 * reload. Everything that posts, reacts or decides a swap calls `useChatRefresh()`.
 */
import { useRouter } from "next/navigation";
import { createContext, useContext } from "react";

export const ChatRefreshContext = createContext<(() => void) | null>(null);

export function useChatRefresh(): () => void {
  const router = useRouter();
  const ctx = useContext(ChatRefreshContext);
  return ctx ?? (() => router.refresh());
}
