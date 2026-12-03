"use client";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import Nav from "./Nav";
import { me } from "@/lib/api";
import { clearSession, currentUser, Role, User } from "@/lib/auth";

// Wraps every page of a portal: checks the login with the server, else sends to this portal's login.
export default function RoleShell({ role, children }: { role: Role; children: React.ReactNode }) {
  const router = useRouter();
  const [user, setUser] = useState<User | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    const u = currentUser();
    if (!u || u.role !== role) {
      router.replace(`/${role}/login`);
      return;
    }
    me()
      .then((fresh) => (fresh.role === role ? setUser(fresh) : (clearSession(), router.replace(`/${role}/login`))))
      .catch((e) => (e.status === 401 ? router.replace(`/${role}/login`) : setError(e.message)));
  }, [role, router]);

  if (error) return <p className="p-10 text-center text-sm text-red-600">{error}</p>;
  if (!user) return <p className="p-10 text-center text-sm text-slate-400">Loading…</p>;
  return (
    <>
      <Nav role={role} name={user.name} />
      <main className="mx-auto max-w-5xl px-4 py-8">{children}</main>
    </>
  );
}
