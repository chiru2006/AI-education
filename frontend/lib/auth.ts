// Demo auth: stores the logged-in user in sessionStorage.
// TODO: replace with Supabase Auth (role read from the profiles table).
export type Role = "student" | "teacher";
export type User = { email: string; name: string; role: Role; className?: string };

export function login(user: User) {
  try { sessionStorage.setItem("user", JSON.stringify(user)); } catch {}
}
export function logout() {
  try { sessionStorage.removeItem("user"); } catch {}
}
export function currentUser(): User | null {
  try {
    const v = sessionStorage.getItem("user");
    return v ? (JSON.parse(v) as User) : null;
  } catch { return null; }
}
