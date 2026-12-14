import { AsyncLocalStorage } from "node:async_hooks";
import { sql } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import path from "node:path";
import * as schema from "./schema";
import { currentTenantId, resolveScope, runWithTenant, scopeStatement, type SystemQuery, type TenantScope } from "./tenant";

/**
 * Database handle. Two drivers, one code path:
 * - DATABASE_URL set (Neon, Supabase, RDS, any Postgres): postgres-js.
 * - Otherwise: embedded PGlite in ./data/pglite for local development.
 * Migrations run at startup for PGlite only. Hosted Postgres migrates at build time (`npm run db:migrate`).
 */
export type Db = PgDatabase<PgQueryResultHKT, typeof schema>;

/** Read lazily: scripts load .env.local after imports are evaluated. */
export const databaseUrl = () => process.env.DATABASE_URL?.trim() || null;
export const PGLITE_DIR = process.env.PGLITE_DATA_DIR ?? path.join(process.cwd(), "data", "pglite");
export const MIGRATIONS_DIR = path.join(process.cwd(), "drizzle");

const g = globalThis as unknown as { __ehrDb?: Promise<Db>; __ehrSystem?: SystemQuery; __evvoraReadBurst?: AsyncLocalStorage<ReadBurst> };

/* eslint-disable @typescript-eslint/no-explicit-any -- driver clients are wrapped structurally */

/**
 * A read burst (see `withTenantRead`): one open transaction, already scoped to one agency, that
 * every query of that agency on the same connection joins instead of opening its own
 * BEGIN / SET LOCAL / COMMIT. `owner` is the real driver client, so a second database (tests run
 * several PGlite instances) never borrows another's transaction; `done` stops a stray, un-awaited
 * query from reaching a transaction that has already committed.
 */
interface ReadBurst {
  owner: unknown;
  orgId: string;
  tx: any;
  done: boolean;
  /** PGlite only: statements in the burst run one at a time (it has a single connection anyway). */
  lock?: Promise<unknown>;
}
const readBurst = (g.__evvoraReadBurst ??= new AsyncLocalStorage<ReadBurst>());
const OPEN_BURST = Symbol.for("evvora.openReadBurst");

function burstFor(owner: unknown, scope: TenantScope): ReadBurst | undefined {
  const b = readBurst.getStore();
  if (!b || b.done || b.owner !== owner) return undefined;
  return scope.kind === "tenant" && scope.orgId === b.orgId ? b : undefined;
}

/** PGlite: the open burst whatever scope the next query needs (its one connection is held by it). */
function pgliteBurst(owner: unknown): ReadBurst | undefined {
  const b = readBurst.getStore();
  return b && !b.done && b.owner === owner ? b : undefined;
}

/** Serialises work on a PGlite burst's transaction. */
function inBurst<T>(b: ReadBurst, fn: () => Promise<T>): Promise<T> {
  const run = (b.lock ?? Promise.resolve()).then(fn, fn);
  b.lock = run.then(() => undefined, () => undefined);
  return run;
}

/** Statements that move a PGlite burst's transaction into another scope and back. */
function switchTo(scope: TenantScope): { text: string; params: string[] }[] {
  const set = scopeStatement(scope);
  return set ? [set] : [{ text: "reset role", params: [] }, { text: "select set_config('app.current_org_id', '', true)", params: [] }];
}

/**
 * Wraps a postgres-js client so every query runs in its tenant scope (see ./tenant.ts). Drizzle
 * only calls `unsafe(q, p)` (optionally `.values()`) and `begin(fn)`; everything else passes through.
 */
export function scopedPostgres(real: any, system: SystemQuery, fixed?: TenantScope): any {
  const scope = async () => fixed ?? (await resolveScope(system));
  const run = async (q: string, p: unknown[] | undefined, values: boolean) => {
    const sc = await scope();
    // Inside withTenantRead for this agency: join its transaction (postgres-js pipelines on it).
    const b = burstFor(real, sc);
    if (b) return values ? b.tx.unsafe(q, p).values() : b.tx.unsafe(q, p);
    const set = scopeStatement(sc);
    if (!set) return values ? real.unsafe(q, p).values() : real.unsafe(q, p);
    const box = await real.begin(async (tx: any) => {
      // Pipelined: both statements go out together, in order, on the transaction's connection.
      const [, rows] = await Promise.all([tx.unsafe(set.text, set.params), values ? tx.unsafe(q, p).values() : tx.unsafe(q, p)]);
      return { rows };
    });
    return box.rows;
  };
  return new Proxy(real, {
    get(target, key) {
      if (key === "unsafe") {
        return (q: string, p?: unknown[]) => {
          let values = false;
          const pending = {
            values() { values = true; return pending; },
            then(ok: (v: unknown) => unknown, fail?: (e: unknown) => unknown) { return run(q, p, values).then(ok, fail); },
          };
          return pending;
        };
      }
      if (key === "begin") {
        // A transaction inside a burst takes its own connection, exactly as outside one.
        return async (fn: (tx: any) => unknown) => {
          const set = scopeStatement(await scope());
          return real.begin(async (tx: any) => {
            if (set) await tx.unsafe(set.text, set.params);
            return fn(tx);
          });
        };
      }
      if (key === OPEN_BURST) {
        return (orgId: string, fn: () => Promise<unknown>) => {
          const set = scopeStatement({ kind: "tenant", orgId })!;
          return real.begin(async (tx: any) => {
            await tx.unsafe(set.text, set.params);
            const b: ReadBurst = { owner: real, orgId, tx, done: false };
            try {
              return await readBurst.run(b, fn);
            } finally {
              b.done = true;
            }
          });
        };
      }
      return Reflect.get(target, key);
    },
  });
}

/** The same wrapper for PGlite (local development and the tests). */
export function scopedPglite(real: any, fixed?: TenantScope): any {
  const system: SystemQuery = async (text, params) => (await real.query(text, params)).rows;
  const scope = async () => fixed ?? (await resolveScope(system));
  return new Proxy(real, {
    get(target, key) {
      if (key === "query") {
        return async (q: string, p?: unknown[], o?: unknown) => {
          const sc = await scope();
          const b = pgliteBurst(target);
          if (b) {
            // PGlite has one connection and the burst holds it, so every query goes through the burst's
            // transaction: in its own savepoint (an error never poisons the burst), switched into the
            // scope this query needs and back when that is not the burst's agency.
            return inBurst(b, async () => {
              const same = burstFor(target, sc) !== undefined;
              await b.tx.query("savepoint evvora_q");
              try {
                if (!same) for (const st of switchTo(sc)) await b.tx.query(st.text, st.params);
                const out = await b.tx.query(q, p, o);
                await b.tx.query("release savepoint evvora_q");
                if (!same) for (const st of switchTo({ kind: "tenant", orgId: b.orgId })) await b.tx.query(st.text, st.params);
                return out;
              } catch (e) {
                await b.tx.query("rollback to savepoint evvora_q");
                throw e;
              }
            });
          }
          const set = scopeStatement(sc);
          if (!set) return target.query(q, p, o);
          return target.transaction(async (tx: any) => {
            await tx.query(set.text, set.params);
            return tx.query(q, p, o);
          });
        };
      }
      if (key === "transaction") {
        return async (fn: (tx: any) => unknown) => {
          const sc = await scope();
          const b = pgliteBurst(target);
          if (b) {
            // Nested in a burst: a savepoint stands in for the transaction (rolled back on error).
            return inBurst(b, async () => {
              await b.tx.query("savepoint evvora_tx");
              try {
                for (const st of switchTo(sc)) await b.tx.query(st.text, st.params);
                const out = await fn(b.tx);
                await b.tx.query("release savepoint evvora_tx");
                for (const st of switchTo({ kind: "tenant", orgId: b.orgId })) await b.tx.query(st.text, st.params);
                return out;
              } catch (e) {
                await b.tx.query("rollback to savepoint evvora_tx");
                throw e;
              }
            });
          }
          const set = scopeStatement(sc);
          return target.transaction(async (tx: any) => {
            if (set) await tx.query(set.text, set.params);
            return fn(tx);
          });
        };
      }
      if (key === OPEN_BURST) {
        return (orgId: string, fn: () => Promise<unknown>) => {
          const set = scopeStatement({ kind: "tenant", orgId })!;
          return target.transaction(async (tx: any) => {
            await tx.query(set.text, set.params);
            const b: ReadBurst = { owner: target, orgId, tx, done: false };
            try {
              return await readBurst.run(b, fn);
            } finally {
              b.done = true;
            }
          });
        };
      }
      const v = Reflect.get(target, key);
      return typeof v === "function" ? v.bind(target) : v;
    },
  });
}

const BIND = Symbol.for("evvora.bindTenant");
const bound = new WeakMap<object, Map<string, Db>>();

/** Lets `bindTenant` build a second handle on the same connection with a fixed scope. */
export function attachBinder(db: Db, make: (scope: TenantScope) => Db): Db {
  (db as any)[BIND] = make;
  return db;
}

/* eslint-enable @typescript-eslint/no-explicit-any */

/**
 * A handle on the same connection whose every query is scoped to one agency, whatever request or
 * scope it runs in. EVV contexts, cron passes and tests use it. A transaction handle is returned
 * as is: it already carries the scope it was opened with.
 */
export function bindTenant(db: Db, orgId: string): Db {
  const make = (db as unknown as Record<symbol, ((s: TenantScope) => Db) | undefined>)[BIND];
  if (!make) return db;
  let perOrg = bound.get(db);
  if (!perOrg) bound.set(db, (perOrg = new Map()));
  let d = perOrg.get(orgId);
  if (!d) perOrg.set(orgId, (d = make({ kind: "tenant", orgId })));
  return d;
}

/** The shared handle, bound to one agency. */
export async function getTenantDb(orgId: string): Promise<Db> {
  return bindTenant(await getDb(), orgId);
}

async function openPostgres(url: string): Promise<Db> {
  const { drizzle } = await import("drizzle-orm/postgres-js");
  const { default: postgres } = await import("postgres");
  // Serverless-friendly: few connections, no prepared statements (works through Neon's pooler).
  const client = postgres(url, { max: 5, prepare: false, idle_timeout: 20, connect_timeout: 10 });
  const system: SystemQuery = async (text, params) => [...(await client.unsafe(text, params as never[]))] as Record<string, unknown>[];
  g.__ehrSystem = system;
  return attachBinder(drizzle(scopedPostgres(client, system), { schema }) as unknown as Db, (scope) => drizzle(scopedPostgres(client, system, scope), { schema }) as unknown as Db);
}

async function openPglite(): Promise<Db> {
  const { mkdirSync } = await import("node:fs");
  const { PGlite } = await import("@electric-sql/pglite");
  const { drizzle } = await import("drizzle-orm/pglite");
  const { migrate } = await import("drizzle-orm/pglite/migrator");
  mkdirSync(PGLITE_DIR, { recursive: true });
  const client = new PGlite(PGLITE_DIR);
  await client.waitReady;
  await migrate(drizzle(client, { schema }), { migrationsFolder: MIGRATIONS_DIR });
  g.__ehrSystem = async (text, params) => (await client.query<Record<string, unknown>>(text, params)).rows;
  return attachBinder(drizzle(scopedPglite(client), { schema }) as unknown as Db, (scope) => drizzle(scopedPglite(client, scope), { schema }) as unknown as Db);
}

/** Singleton connection. Survives Next.js dev hot reloads via globalThis. */
export function getDb(): Promise<Db> {
  if (!g.__ehrDb) {
    const url = databaseUrl();
    g.__ehrDb = url ? openPostgres(url) : openPglite();
  }
  return g.__ehrDb;
}

/** Apply pending migrations to whichever database is configured. Used by scripts/migrate.ts and the build. */
export async function migrateDb(): Promise<"postgres" | "pglite"> {
  const url = databaseUrl();
  if (url) {
    const { drizzle } = await import("drizzle-orm/postgres-js");
    const { migrate } = await import("drizzle-orm/postgres-js/migrator");
    const { default: postgres } = await import("postgres");
    const client = postgres(url, { max: 1, prepare: false });
    try {
      await migrate(drizzle(client), { migrationsFolder: MIGRATIONS_DIR });
    } finally {
      await client.end();
    }
    return "postgres";
  }
  await getDb();
  return "pglite";
}

/**
 * Runs `fn` in one transaction scoped to `orgId`: `SET LOCAL app.current_org_id` (and the RLS role)
 * before anything else, so every statement inside sees only that agency.
 */
export function withTenant<T>(db: Db, orgId: string, fn: (tx: Parameters<Parameters<Db["transaction"]>[0]>[0]) => Promise<T>): Promise<T> {
  return runWithTenant(orgId, () => db.transaction(fn));
}

/**
 * Runs a burst of reads for one agency in ONE scoped transaction (Dec 14, 2026): a single
 * BEGIN / SET LOCAL / COMMIT instead of one per query. Every query `fn` makes for this agency, on
 * any handle over the same connection (getDb(), a bound handle, an EVV context), joins it; queries
 * for another scope keep their own (on PGlite they run inside it, switched there and back). Same
 * behaviour on Postgres and PGlite.
 *
 * Meant for reads. If the batched pass fails (for example one query errored and the transaction was
 * aborted), `fn` runs once more the ordinary way, so a burst can only ever be as reliable as the
 * unbatched code. Next.js control flow (redirect, notFound) is passed straight through.
 */
export async function withTenantRead<T>(orgId: string, fn: () => Promise<T>, handle?: Db): Promise<T> {
  const db = handle ?? (await getDb());
  const open = ((db as unknown as { $client?: Record<symbol, unknown> }).$client)?.[OPEN_BURST] as ((orgId: string, fn: () => Promise<T>) => Promise<T>) | undefined;
  if (!open || readBurst.getStore()?.done === false) return runWithTenant(orgId, fn);
  try {
    return await runWithTenant(orgId, () => open(orgId, fn));
  } catch (e) {
    if (typeof (e as { digest?: unknown })?.digest === "string" && String((e as { digest: string }).digest).startsWith("NEXT_")) throw e;
    return runWithTenant(orgId, fn);
  }
}

/**
 * The agency in scope. With a handle (`db`, a bound handle or an open transaction) the database
 * itself answers: the transaction's app.current_org_id. Without one: the explicit scope, then the
 * signed-in request. In the system scope it is only answered while exactly one agency exists.
 */
export async function currentOrganizationId(db?: Executor): Promise<string> {
  if (db) {
    const set = rowsOf(await db.execute(sql`select nullif(current_setting('app.current_org_id', true), '') as org`))[0]?.org;
    if (typeof set === "string" && set) return set;
    const orgs = rowsOf(await db.execute(sql`select id from organizations order by created_at limit 2`));
    return onlyOrg(orgs.map((r) => r.id as string));
  }
  await getDb();
  const system = g.__ehrSystem!;
  const tenant = await currentTenantId(system);
  if (tenant) return tenant;
  return onlyOrg((await system("select id from organizations order by created_at limit 2", [])).map((r) => r.id as string));
}

function onlyOrg(ids: string[]): string {
  if (ids.length === 1) return ids[0];
  throw new Error(ids.length ? "No agency in scope: wrap this in runWithTenant(orgId, …)." : "Organization is not configured.");
}

type Executor = Db | Parameters<Parameters<Db["transaction"]>[0]>[0];
const rowsOf = (r: unknown): Record<string, unknown>[] => ((r as { rows?: Record<string, unknown>[] }).rows ?? (r as Record<string, unknown>[]));

/** Every agency, read as the system. For cron fan-out. */
export async function listOrganizationIds(): Promise<string[]> {
  await getDb();
  return (await g.__ehrSystem!("select id from organizations order by created_at", [])).map((r) => r.id as string);
}

/**
 * Runs `fn` once per agency, each pass in its own tenant scope (and with a handle bound to it), so a
 * cron can never mix two agencies' rows. One agency failing does not stop the others.
 */
export async function forEachOrganization<T>(fn: (orgId: string, db: Db) => Promise<T>): Promise<{ orgId: string; result?: T; error?: string }[]> {
  const out: { orgId: string; result?: T; error?: string }[] = [];
  for (const orgId of await listOrganizationIds()) {
    try {
      out.push({ orgId, result: await runWithTenant(orgId, async () => fn(orgId, await getTenantDb(orgId))) });
    } catch (e) {
      out.push({ orgId, error: e instanceof Error ? e.message : String(e) });
    }
  }
  return out;
}

export { schema };
export { runWithTenant, runAsSystem } from "./tenant";
