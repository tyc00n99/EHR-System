import { SignFlow } from "../sign-ui";

/** Only a path on this site, never another origin. */
function safeNext(v: unknown): string | null {
  return typeof v === "string" && /^\/(?!\/)[\w\-/?=&.%]*$/.test(v) ? v : null;
}

export default async function SignPage({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const [{ token }, sp] = await Promise.all([params, searchParams]);
  return <SignFlow token={token} next={safeNext(sp.next)} />;
}
