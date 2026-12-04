"use client";
// The side menu. Students and teachers get different links.
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { logoutApi } from "@/lib/api";
import { clearSession, Role } from "@/lib/auth";

const LINKS: Record<Role, { href: string; label: string }[]> = {
  student: [
    { href: "/student", label: "Dashboard" },
    { href: "/student/library", label: "Notes library" },
    { href: "/student/class-notes", label: "Class notes" },
    { href: "/student/courses", label: "Courses" },
    { href: "/student/practice", label: "Practice" },
    { href: "/student/companion", label: "Companion" },
    { href: "/student/interview", label: "Viva & Interview" },
  ],
  teacher: [
    { href: "/teacher", label: "Dashboard" },
    { href: "/teacher/library", label: "Library" },
    { href: "/teacher/notes", label: "Subject notes" },
    { href: "/teacher/weekly", label: "Weekly AI quizzes" },
  ],
};

export default function Nav({ role, name }: { role: Role; name?: string }) {
  const path = usePathname();
  const router = useRouter();
  async function logout() {
    await logoutApi();
    clearSession();
    router.push(`/${role}/login`);
  }
  return (
    <header className="sticky top-0 z-10 border-b border-indigo-100 bg-white/90 backdrop-blur">
      <nav className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-3">
        <Link href={`/${role}`} className="text-lg font-bold text-indigo-700">
          Class<span className="text-slate-900">Mind</span>
          <span className="ml-2 rounded bg-indigo-50 px-2 py-0.5 text-xs font-semibold capitalize text-indigo-600">{role}</span>
        </Link>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm font-medium text-slate-600">
          {LINKS[role].map((l) => (
            <Link key={l.href} href={l.href} className={path === l.href || (l.href !== `/${role}` && path.startsWith(l.href)) ? "text-indigo-700" : "hover:text-indigo-700"}>{l.label}</Link>
          ))}
          {name && <span className="hidden text-slate-400 sm:inline">· {name}</span>}
          <button onClick={logout} className="rounded-md border border-slate-300 px-3 py-1 text-xs hover:bg-slate-50">Logout</button>
        </div>
      </nav>
    </header>
  );
}
