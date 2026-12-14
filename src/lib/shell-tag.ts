/**
 * The office shell's cache tag and its invalidation (Dec 14, 2026). Kept apart from
 * `shell-cache.ts` so `src/db/audited.ts` can drop an agency's shell cache without importing the
 * queries it caches.
 *
 * A tag is the agency's UUID and nothing else: no name, PMI or other identifier ever goes in one.
 */
export const SHELL_TTL_SECONDS = 30;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function shellTag(orgId: string): string {
  if (!UUID.test(orgId)) throw new Error("shellTag needs an organization id.");
  return `org:${orgId.toLowerCase()}:shell`;
}

const pending = new Set<string>();

/**
 * Drops an agency's cached shell counts so the next page shows the change. Called by `audited()`
 * after every insert, update and delete. Several writes in one tick revalidate once. Outside the
 * Next.js server (scripts, tests) and wherever Next refuses it (during a render), it does nothing:
 * the 30-second expiry still bounds how stale a count can be.
 */
export function invalidateShell(orgId: string | null | undefined): void {
  if (!orgId || !UUID.test(orgId) || !process.env.NEXT_RUNTIME) return;
  const tag = shellTag(orgId);
  if (pending.has(tag)) return;
  pending.add(tag);
  queueMicrotask(() => {
    pending.delete(tag);
    import("next/cache")
      .then(({ revalidateTag }) => {
        try {
          revalidateTag(tag, { expire: 0 });
        } catch {
          /* not allowed here (a render); the TTL covers it */
        }
      })
      .catch(() => undefined);
  });
}
