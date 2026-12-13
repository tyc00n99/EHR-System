import { redirect } from "next/navigation";
import { getSessionUser, signOut } from "@/lib/auth";
import { mayUseApp, SUPPORT_EMAIL } from "@/lib/platform/org-status";

export const metadata = { title: "Account suspended" };

async function leave() {
  "use server";
  await signOut();
  redirect("/login");
}

/**
 * Where every page sends a login whose agency is suspended (requireUser). Says what happened and who
 * to contact, nothing more: no agency data is read here beyond the agency's own name.
 */
export default async function SuspendedPage() {
  const user = await getSessionUser();
  if (user && mayUseApp(user.organizationStatus, user.isPlatformAdmin)) redirect("/");
  return (
    <div className="flex min-h-dvh items-center justify-center bg-[#f4f4f4] px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-[max(1rem,env(safe-area-inset-top))]">
      <div className="w-[420px] max-w-full rounded-[22px] border border-[#e6e6e6] bg-[#fafafa] p-9 shadow-[0_24px_60px_-20px_rgba(6,56,74,0.25)]">
        {/* eslint-disable-next-line @next/next/no-img-element -- static brand asset */}
        <img src="/evvora-wordmark.svg" alt="EVVora" width={84} height={22} className="h-[22px] w-auto" />
        <div role="heading" aria-level={1} className="mb-2 mt-5 text-[24px] font-semibold leading-tight tracking-tight text-[#1a1a1a]">
          Account suspended
        </div>
        <p className="text-[14px] text-[#4b4b4b]">
          {user ? <>{user.organizationName}&rsquo;s EVVora account is suspended, so the app is closed for now. </> : <>This EVVora account is suspended. </>}
          Your records are kept safe and nothing has been deleted.
        </p>
        <p className="mt-3 text-[14px] text-[#4b4b4b]">
          Contact <a className="font-semibold text-clay-text hover:underline" href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a> to reopen it.
        </p>
        {user ? (
          <form action={leave} className="mt-6">
            <button className="text-[13.5px] font-semibold text-clay-text hover:underline">Sign out</button>
          </form>
        ) : (
          <div className="mt-6 text-[13.5px] font-semibold text-clay-text">
            <a href="/login" className="hover:underline">← Back to log in</a>
          </div>
        )}
      </div>
    </div>
  );
}
