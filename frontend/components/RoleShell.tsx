"use client";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import Nav from "./Nav";
import { currentUser, Role, User } from "@/lib/auth";

// Wraps every page of a section: sends people to the right login if they are not signed in with this role.
export default function RoleShell({ role, children }: { role: Role; children: React.ReactNode }) {
  const router = useRouter();
  const [user, setUser] = useState<User | null>(null);

  useEffect(() => {
    const u = currentUser();
    if (!u || u.role !== role) router.replace(`/${role}/login`);
    else setUser(u);
  }, [role, router]);

  if (!user) return <p className="p-10 text-center text-sm text-slate-400">Loading…</p>;
  return (
    <>
      <Nav role={role} name={user.name} />
      <main className="mx-auto max-w-5xl px-4 py-8">{children}</main>
    </>
  );
}
