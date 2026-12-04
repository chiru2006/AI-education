"use client";
// Sign in / sign up / verify email / forgot password, shared by the student and teacher portals.
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { forgotPassword, login, resendVerify, resetPassword, signup, verifyEmail } from "@/lib/api";
import { Role, saveSession } from "@/lib/auth";

const COPY: Record<Role, { title: string; sub: string; accent: string; other: Role }> = {
  student: { title: "Student", sub: "Practise from your notes, take assigned tests and see what to revise.", accent: "bg-indigo-600 hover:bg-indigo-700", other: "teacher" },
  teacher: { title: "Teacher", sub: "Assign tests to your class and see where students struggle.", accent: "bg-emerald-600 hover:bg-emerald-700", other: "student" },
};

export default function LoginForm({ role }: { role: Role }) {
  const router = useRouter();
  const c = COPY[role];
  const [mode, setMode] = useState<"signin" | "signup" | "forgot" | "reset" | "verify">("signin");
  const [code, setCode] = useState("");
  const [info, setInfo] = useState("");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [cls, setCls] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    if ((mode === "signup" || mode === "reset") && password.length < 6) return setError("Password must be at least 6 characters.");
    if ((mode === "reset" || mode === "verify") && !/^\d{6}$/.test(code.trim())) return setError("Enter the 6-digit code from the email.");
    setBusy(true);
    try {
      if (mode === "forgot") {
        const r = await forgotPassword(email.trim(), role);
        setInfo(r.message);
        setMode("reset");
        setPassword("");
        setBusy(false);
        return;
      }
      if (mode === "signup") {
        const s = await signup({ name: name.trim(), email: email.trim(), password, role, class_name: role === "student" ? cls.trim() : undefined });
        if ("status" in s) {
          setInfo(s.message);
          setCode("");
          setMode("verify");
          setBusy(false);
          return;
        }
        saveSession(s);
        router.push(`/${role}`);
        return;
      }
      const r =
        mode === "verify"
          ? await verifyEmail(email.trim(), code.trim())
          : mode === "reset"
          ? await resetPassword(email.trim(), code.trim(), password)
          : await login({ email: email.trim(), password, role });
      saveSession(r);
      router.push(`/${role}`);
    } catch (err) {
      const msg = (err as Error).message;
      if (msg.startsWith("EMAIL_NOT_VERIFIED")) {
        setInfo("Your email is not verified yet. We emailed you a 6-digit code.");
        setCode("");
        setMode("verify");
      } else setError(msg);
      setBusy(false);
    }
  }

  async function resend() {
    setError("");
    try {
      const r = await resendVerify(email.trim());
      setInfo(r.message);
    } catch (err) {
      setError((err as Error).message);
    }
  }

  const heading = { signin: "sign in", signup: "sign up", forgot: "password reset", reset: "set a new password", verify: "email verification" }[mode];
  const action = { signin: "Sign in", signup: "Create account", forgot: "Email me a code", reset: "Save new password", verify: "Verify and continue" }[mode];

  const field = "w-full rounded-lg border border-slate-300 px-3 py-2";
  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-50 px-4">
      <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-8 shadow-sm">
        <p className="text-lg font-bold text-indigo-700">Class<span className="text-slate-900">Mind</span></p>
        <h1 className="mt-4 text-2xl font-bold">{c.title} {heading}</h1>
        <p className="mt-1 text-sm text-slate-500">{c.sub}</p>

        {(mode === "signin" || mode === "signup") && <div className="mt-6 grid grid-cols-2 rounded-lg bg-slate-100 p-1 text-sm font-medium">
          {(["signin", "signup"] as const).map((m) => (
            <button key={m} type="button" onClick={() => { setMode(m); setError(""); }}
              className={`rounded-md py-1.5 ${mode === m ? "bg-white shadow-sm" : "text-slate-500"}`}>
              {m === "signin" ? "Sign in" : "Create account"}
            </button>
          ))}
        </div>}

        {mode === "forgot" && <p className="mt-4 text-sm text-slate-600">Enter your account email. We will email you a 6-digit code.</p>}
        <form onSubmit={submit} className="mt-4 space-y-3 text-sm">
          {mode === "signup" && <input required value={name} onChange={(e) => setName(e.target.value)} placeholder="Full name" className={field} />}
          {mode === "verify" && <p className="rounded-lg bg-indigo-50 px-3 py-2 text-indigo-800">{info} Check Spam too.</p>}
          <input required type="email" readOnly={mode === "verify"} value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@college.edu" className={field} />
          {mode === "signup" && role === "student" && (
            <input required value={cls} onChange={(e) => setCls(e.target.value)} placeholder="Class (e.g. 5th Sem A)" className={field} />
          )}
          {(mode === "reset" || mode === "verify") && (
            <input required inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value)} placeholder="6-digit code from the email" className={`${field} tracking-widest`} />
          )}
          {mode !== "forgot" && mode !== "verify" && (
            <input required type="password" value={password} onChange={(e) => setPassword(e.target.value)}
              placeholder={mode === "signin" ? "Password" : mode === "reset" ? "New password (min 6 characters)" : "Password (min 6 characters)"} className={field} />
          )}
          {info && mode === "reset" && <p className="text-emerald-700">{info} Check Spam too.</p>}
          {error && <p className="text-red-600">{error}</p>}
          <button disabled={busy} className={`w-full rounded-lg py-2 font-semibold text-white disabled:opacity-60 ${c.accent}`}>
            {busy ? "Please wait…" : action}
          </button>
        </form>
        <div className="mt-3 text-center text-sm">
          {mode === "signin" && <button type="button" onClick={() => { setMode("forgot"); setError(""); }} className="text-indigo-600">Forgot password?</button>}
          {mode === "verify" && <button type="button" onClick={resend} className="mr-4 text-indigo-600">Resend code</button>}
          {(mode === "forgot" || mode === "reset" || mode === "verify") && <button type="button" onClick={() => { setMode("signin"); setError(""); setInfo(""); }} className="text-indigo-600">Back to sign in</button>}
        </div>

        {!process.env.NEXT_PUBLIC_APP_ROLE && (
          <p className="mt-6 text-center text-xs text-slate-500">
            Are you a {c.other}? <Link href={`/${c.other}/login`} className="font-semibold text-indigo-600">Go to {c.other} portal</Link>
          </p>
        )}
      </div>
    </div>
  );
}
