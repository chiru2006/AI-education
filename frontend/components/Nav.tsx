"use client";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { logout, Role } from "@/lib/auth";

const LINKS: Record<Role, { href: string; label: string }[]> = {
  student: [
    { href: "/student", label: "Dashboard" },
    { href: "/student/practice", label: "Practice" },
    { href: "/student/interview", label: "Mock Interview" },
  ],
  teacher: [{ href: "/teacher", label: "Dashboard" }],
};

export default function Nav({ role, name }: { role: Role; name?: string }) {
  const path = usePathname();
  const router = useRouter();
  return (
    <header className="sticky top-0 z-10 border-b border-indigo-100 bg-white/90 backdrop-blur">
      <nav className="mx-auto flex max-w-5xl items-center justify-between px-4 py-3">
        <Link href={`/${role}`} className="text-lg font-bold text-indigo-700">
          Class<span className="text-slate-900">Mind</span>
          <span className="ml-2 rounded bg-indigo-50 px-2 py-0.5 text-xs font-semibold capitalize text-indigo-600">{role}</span>
        </Link>
        <div className="flex items-center gap-4 text-sm font-medium text-slate-600">
          {LINKS[role].map((l) => (
            <Link key={l.href} href={l.href} className={path === l.href ? "text-indigo-700" : "hover:text-indigo-700"}>
              {l.label}
            </Link>
          ))}
          {name && <span className="hidden text-slate-400 sm:inline">· {name}</span>}
          <button
            onClick={() => { logout(); router.push(`/${role}/login`); }}
            className="rounded-md border border-slate-300 px-3 py-1 text-xs hover:bg-slate-50"
          >
            Logout
          </button>
        </div>
      </nav>
    </header>
  );
}
