"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { login, Role } from "@/lib/auth";

const COPY: Record<Role, { title: string; sub: string; accent: string; other: Role }> = {
  student: { title: "Student login", sub: "Practise from your notes, see your gap report and what to revise.", accent: "bg-indigo-600 hover:bg-indigo-700", other: "teacher" },
  teacher: { title: "Teacher login", sub: "Assign tests and see where your whole class struggles.", accent: "bg-emerald-600 hover:bg-emerald-700", other: "student" },
};

export default function LoginForm({ role }: { role: Role }) {
  const router = useRouter();
  const c = COPY[role];
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [cls, setCls] = useState("5th Sem A");

  function submit(e: React.FormEvent) {
    e.preventDefault();
    // TODO: Supabase Auth sign-in; read role from profiles and reject if it does not match.
    login({ name: name || email.split("@")[0], email, role, className: role === "student" ? cls : undefined });
    router.push(`/${role}`);
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-50 px-4">
      <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-8 shadow-sm">
        <Link href={`/${role}/login`} className="text-lg font-bold text-indigo-700">Class<span className="text-slate-900">Mind</span></Link>
        <h1 className="mt-4 text-2xl font-bold">{c.title}</h1>
        <p className="mt-1 text-sm text-slate-500">{c.sub}</p>
        <form onSubmit={submit} className="mt-6 space-y-3 text-sm">
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Full name" className="w-full rounded-lg border border-slate-300 px-3 py-2" />
          <input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@college.edu" className="w-full rounded-lg border border-slate-300 px-3 py-2" />
          {role === "student" && (
            <input value={cls} onChange={(e) => setCls(e.target.value)} placeholder="Class (e.g. 5th Sem A)" className="w-full rounded-lg border border-slate-300 px-3 py-2" />
          )}
          <input type="password" placeholder="Password" className="w-full rounded-lg border border-slate-300 px-3 py-2" />
          <button className={`w-full rounded-lg py-2 font-semibold text-white ${c.accent}`}>Sign in</button>
        </form>
        {!process.env.NEXT_PUBLIC_APP_ROLE && (
          <p className="mt-6 text-center text-xs text-slate-500">
            Are you a {c.other}? <Link href={`/${c.other}/login`} className="font-semibold text-indigo-600">Go to {c.other} login</Link>
          </p>
        )}
      </div>
    </div>
  );
}
