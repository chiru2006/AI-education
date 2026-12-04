// Login sessions in the browser. Students and teachers each have their own saved session
// (classmind_session_student / classmind_session_teacher), so both can be signed in at once.
import { Role, User } from "./types";
export type { Role, User } from "./types";

// Login session: token + user. Each portal keeps its OWN session, so a teacher and a student
// can be signed in at the same time in one browser without replacing each other's login.
type Session = { token: string; user: User };
const KEY = (role: Role) => `classmind_session_${role}`;

function pathRole(): Role {
  try { return window.location.pathname.startsWith("/teacher") ? "teacher" : "student"; } catch { return "student"; }
}

export function saveSession(s: Session) {
  try { localStorage.setItem(KEY(s.user.role), JSON.stringify(s)); } catch {}
}
export function clearSession(role: Role = pathRole()) {
  try { localStorage.removeItem(KEY(role)); } catch {}
}
function read(role: Role = pathRole()): Session | null {
  try {
    const v = localStorage.getItem(KEY(role));
    if (v) return JSON.parse(v) as Session;
    // older versions kept one shared session: reuse it only if it belongs to this portal
    const old = localStorage.getItem("classmind_session");
    if (old) {
      const s = JSON.parse(old) as Session;
      localStorage.removeItem("classmind_session");
      saveSession(s);
      if (s.user?.role === role) return s;
    }
    return null;
  } catch { return null; }
}
export function currentUser(): User | null { return read()?.user ?? null; }
export function token(): string | null { return read()?.token ?? null; }
