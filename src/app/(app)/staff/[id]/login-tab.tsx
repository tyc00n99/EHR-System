"use client";

import { useActionState, useRef, useState, useTransition } from "react";
import { toast } from "sonner";
import { cx, Input } from "@/components/kit";
import type { ActionState } from "@/lib/validation";
import { sendLoginReset, setLoginUsername, updateLogin } from "../actions";
import type { SecuritySummary } from "@/lib/staff-auth/service";
import { SecurityBand } from "./security-band";
import { LoginPanel } from "./panels";
import { BTN_PRIMARY, BTN_QUIET, MONO, Tag } from "./ui";

/**
 * The Login tab as a settings sheet (Dec 9, 2026, Tycoon's spec): four bands, label on the left,
 * the control on the right — Account, Permissions, Password & access, Recent sign-ins. Every change
 * goes through the existing `updateLogin` action, which keeps role and active together, so each
 * control sends the other two values unchanged. Only timestamps are recorded for sign-ins, so
 * there is no device or city column.
 */

type Role = "admin" | "supervisor" | "dsp";
interface LoginInfo { id: string; email: string; username: string | null; role: Role; active: boolean; createdAt: string }

const ROLES: { key: Role; label: string; can: string }[] = [
  { key: "dsp", label: "Caregiver", can: "Their own assigned clients and notes. Cannot see pay rates or other team members' records." },
  { key: "supervisor", label: "Supervisor", can: "Every client and note, the schedule, team records and the review queue. No pay rates, billing or settings." },
  { key: "admin", label: "Admin", can: "Everything, including pay rates, billing, settings and the audit log." },
];

function Band({ title, hint, children }: { title: string; hint: string; children: React.ReactNode }) {
  return (
    <section className="grid gap-3 py-6 first:pt-0 md:grid-cols-[230px_minmax(0,1fr)] md:gap-7 [&+&]:border-t [&+&]:border-[#F2F1F0]">
      <div>
        <div className="text-[15px] font-semibold text-[#1A1816]">{title}</div>
        <div className="mt-0.5 text-[14px] text-[#68625A]">{hint}</div>
      </div>
      <div className="min-w-0">{children}</div>
    </section>
  );
}

export function LoginTab({ staffId, firstName, login, defaultEmail, isSelf, signIns, emailReady, security }: {
  staffId: string; firstName: string; login: LoginInfo | null; defaultEmail: string; isSelf: boolean; signIns: string[]; emailReady: boolean; security: SecuritySummary | null;
}) {
  if (!login) {
    return (
      <div className="mx-auto max-w-[960px]">
        <Band title="Account" hint="Login identity and status">
          <div className="max-w-md rounded-[12px] bg-[#F6F6F7] p-5 shadow-[0_1px_3px_rgba(15,23,42,0.04),0_0_0_1px_rgba(15,23,42,0.05)]">
            <LoginPanel staffId={staffId} login={null} defaultEmail={defaultEmail} isSelf={false} />
          </div>
        </Band>
      </div>
    );
  }
  return <LoginSettings staffId={staffId} firstName={firstName} login={login} isSelf={isSelf} signIns={signIns} emailReady={emailReady} security={security} />;
}

function LoginSettings({ staffId, firstName, login, isSelf, signIns, emailReady, security }: { staffId: string; firstName: string; login: LoginInfo; isSelf: boolean; signIns: string[]; emailReady: boolean; security: SecuritySummary | null }) {
  const [role, setRole] = useState<Role>(login.role);
  const [settingPw, setSettingPw] = useState(false);
  const [sending, startSend] = useTransition();
  const form = useRef<HTMLFormElement>(null);
  const pw = useRef<HTMLInputElement>(null);
  const activeRef = useRef<HTMLInputElement>(null);
  const roleRef = useRef<HTMLInputElement>(null);
  const last = useRef<string>("");
  const [state, act, saving] = useActionState<ActionState, FormData>(async (prev, fd) => {
    const r = await updateLogin(login.id, staffId, prev, fd);
    if (r.message || r.errors) { if (r.message) toast.error(r.message); setRole(login.role); }
    else { toast.success(last.current || "Saved."); setSettingPw(false); }
    return r;
  }, {});

  // One form; each control fills the hidden fields it changes and submits.
  const submit = (patch: { role?: Role; active?: boolean; password?: string }, done: string) => {
    if (!form.current) return;
    roleRef.current!.value = patch.role ?? role;
    activeRef.current!.value = (patch.active ?? login.active) ? "on" : "";
    pw.current!.value = patch.password ?? "";
    last.current = done;
    form.current.requestSubmit();
  };
  const desc = ROLES.find((r) => r.key === role)!.can;

  return (
    <div className="mx-auto max-w-[960px]">
      <form ref={form} action={act} className="hidden" aria-hidden>
        <input ref={roleRef} name="role" defaultValue={login.role} />
        <input ref={activeRef} name="active" defaultValue={login.active ? "on" : ""} />
        <input ref={pw} name="password" defaultValue="" />
      </form>

      <Band title="Account" hint="Login identity and status">
        <div className="flex items-center gap-4 rounded-[12px] bg-[#F6F6F7] px-5 py-4 shadow-[0_1px_3px_rgba(15,23,42,0.04),0_0_0_1px_rgba(15,23,42,0.05)]">
          <div className="min-w-0 flex-1">
            <div className="truncate text-[15px] font-semibold text-[#1A1816]">{login.email}</div>
            <div className="text-[14px] text-[#68625A]">Created <span className={MONO}>{login.createdAt}</span></div>
          </div>
          <Tag tone={login.active ? "ok" : "muted"}>{login.active ? "Active" : "Turned off"}</Tag>
        </div>
        <UsernameField userId={login.id} staffId={staffId} firstName={firstName} initial={login.username} />
      </Band>

      <Band title="Permissions" hint={`What ${firstName} can access`}>
        <div role="radiogroup" aria-label="Role" className="flex flex-wrap gap-2">
          {ROLES.map((r) => {
            const on = role === r.key;
            return (
              <button key={r.key} type="button" role="radio" aria-checked={on} disabled={saving || isSelf}
                onClick={() => { if (r.key === role) return; setRole(r.key); submit({ role: r.key }, `${firstName} is now ${r.key === "dsp" ? "a caregiver" : `an ${r.label.toLowerCase()}`.replace("an supervisor", "a supervisor")}.`); }}
                className={cx("h-10 rounded-[9px] px-4 text-[14.5px] font-medium transition-colors disabled:cursor-not-allowed", on ? "bg-row-selected text-clay-text shadow-[0_0_0_1px_#E8B9A9]" : "bg-[#F6F6F7] text-[#46413C] hover:bg-[#F2F1F0]", !on && isSelf && "opacity-50")}>
                {r.label}
              </button>
            );
          })}
        </div>
        <p className="mt-2.5 text-[14px] text-[#68625A]">{desc}{isSelf && " You cannot change your own role."}</p>
        {state.errors?.role && <p className="mt-1 text-[13px] text-danger">{state.errors.role}</p>}
      </Band>

      <Band title="Password & access" hint="Reset or revoke sign-in">
        <div className="flex flex-wrap gap-2">
          {emailReady && login.active && (
            <button type="button" disabled={sending} className={BTN_QUIET} onClick={() => startSend(async () => { const r = await sendLoginReset(staffId); if (r.ok) toast.success(r.message); else toast.error(r.message); })}>{sending ? "Sending…" : "Send password reset email"}</button>
          )}
          <button type="button" onClick={() => setSettingPw((v) => !v)} className={BTN_QUIET}>Set a temporary password</button>
          {login.active ? (
            <button type="button" disabled={saving || isSelf} title={isSelf ? "You cannot turn off your own login" : undefined} onClick={() => { if (confirm(`Turn off ${firstName}'s login? They will not be able to sign in or clock in until it is reactivated.`)) submit({ active: false }, "Login turned off."); }} className={cx(BTN_QUIET, "text-[#A62B2B]")}>Turn off login</button>
          ) : (
            <button type="button" disabled={saving} onClick={() => submit({ active: true }, "Login reactivated.")} className={BTN_PRIMARY}>Reactivate</button>
          )}
        </div>
        {settingPw && (
          <TempPassword error={state.errors?.password} saving={saving} onSave={(v) => submit({ password: v }, "Password set. Share it with them privately.")} onCancel={() => setSettingPw(false)} />
        )}
        {!emailReady && <p className="mt-2.5 text-[13.5px] text-[#68625A]">Reset emails are off until email is set up, so set a temporary password and share it privately.</p>}
      </Band>

      {security && (
        <Band title="Sign-in security" hint="Face ID and two-step verification">
          <SecurityBand userId={login.id} staffId={staffId} firstName={firstName} isSelf={isSelf} s={security} />
        </Band>
      )}

      <Band title="Recent sign-ins" hint={signIns.length ? `Last ${signIns.length} recorded` : "None recorded"}>
        {signIns.length === 0 ? (
          <div className="rounded-[12px] bg-[#F6F6F7] px-5 py-4 text-[14px] text-[#68625A]">Has not signed in yet.</div>
        ) : (
          <ul className="rounded-[12px] bg-[#F6F6F7] px-5 py-3 shadow-[0_1px_3px_rgba(15,23,42,0.04),0_0_0_1px_rgba(15,23,42,0.05)]">
            {signIns.map((s, i) => <li key={i} className={cx("py-1.5 text-[14px] text-[#1A1816]", MONO)}>{s}</li>)}
          </ul>
        )}
      </Band>
    </div>
  );
}

function TempPassword({ error, saving, onSave, onCancel }: { error?: string; saving: boolean; onSave: (v: string) => void; onCancel: () => void }) {
  const [v, setV] = useState("");
  return (
    <div className="mt-3 max-w-md">
      <div className="flex gap-2">
        <Input value={v} onChange={(e) => setV(e.target.value)} type="text" autoComplete="off" placeholder="At least 10 characters" aria-label="Temporary password" className="h-9 flex-1" />
        <button type="button" disabled={saving || v.length < 10} onClick={() => onSave(v)} className={BTN_PRIMARY}>{saving ? "Saving…" : "Save"}</button>
        <button type="button" onClick={onCancel} className="h-9 px-2 text-[14px] text-[#68625A] hover:text-[#1A1816]">Cancel</button>
      </div>
      {error && <p className="mt-1 text-[13px] text-danger">{error}</p>}
    </div>
  );
}

/** Optional username: staff can sign in with it or with their email. */
function UsernameField({ userId, staffId, firstName, initial }: { userId: string; staffId: string; firstName: string; initial: string | null }) {
  const [value, setValue] = useState(initial ?? "");
  const [saved, setSaved] = useState(initial ?? "");
  const [error, setError] = useState<string | null>(null);
  const [saving, start] = useTransition();
  const dirty = value.trim().toLowerCase() !== saved;
  const save = () => start(async () => {
    const r = await setLoginUsername(userId, staffId, value);
    if (!r.ok) { setError(r.message); return; }
    setError(null);
    setSaved(r.username ?? "");
    setValue(r.username ?? "");
    toast.success(r.username ? `${firstName} can now sign in as ${r.username}.` : "Username removed. The email still works.");
  });
  return (
    <div className="mt-3">
      <label htmlFor="login-username" className="text-[14px] font-medium text-[#1A1816]">Username <span className="font-normal text-[#68625A]">(optional)</span></label>
      <div className="mt-1.5 flex max-w-md gap-2">
        <Input id="login-username" value={value} placeholder="e.g. mustafa.ali" autoCapitalize="none" autoCorrect="off" spellCheck={false}
          onChange={(e) => { setValue(e.target.value); setError(null); }}
          onKeyDown={(e) => { if (e.key === "Enter" && dirty) { e.preventDefault(); save(); } }} />
        <button type="button" disabled={!dirty || saving} onClick={save} className={cx(BTN_PRIMARY, "shrink-0 disabled:opacity-50")}>{saving ? "Saving…" : "Save"}</button>
      </div>
      <p className={cx("mt-1.5 text-[13.5px]", error ? "text-danger" : "text-[#68625A]")}>{error ?? `${firstName} can sign in with this or with their email.`}</p>
    </div>
  );
}
