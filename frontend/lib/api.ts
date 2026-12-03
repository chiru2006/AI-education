import { clearSession, token } from "./auth";
import { AssignResponse, Attempt, ClassNotes, Schedule, CompanionAnswer, Course, CourseReport, CourseSummary, EditableQuestion, Lang, MyTest, Note, Quiz, QuizResult, Role, SubjectProgress, TeacherSummary, TeacherTest, User } from "./types";

const BASE = process.env.NEXT_PUBLIC_API_URL;

export class ApiError extends Error {
  status: number;
  constructor(message: string, status = 0) { super(message); this.status = status; }
}

// Turn the server's form-check errors into a clear sentence (which field, and too long / too short / missing).
const FIELD_NAMES: Record<string, string> = { text: "Notes", material_text: "Notes", title: "Title", subject: "Subject", name: "Name",
  email: "Email", password: "Password", new_password: "Password", class_name: "Class", question: "Question", code: "Code" };
function formError(items: { loc?: (string | number)[]; type?: string; ctx?: { max_length?: number; min_length?: number } }[]) {
  const e = items[0] || {};
  const key = String(e.loc?.[e.loc.length - 1] ?? "");
  const field = FIELD_NAMES[key] || "A field";
  if (e.type === "string_too_long") return `${field} is too long (max ${e.ctx?.max_length?.toLocaleString()} characters). Shorten it or split it into parts.`;
  if (e.type === "string_too_short") return `${field} is too short (at least ${e.ctx?.min_length} characters).`;
  if (e.type === "missing") return `${field} is missing.`;
  return "Please check the form: some fields are missing or not valid.";
}

async function call<T>(path: string, opts: { body?: unknown; form?: FormData; method?: string; timeoutMs?: number } = {}): Promise<T> {
  if (!BASE) throw new ApiError("Backend address is not set. Add NEXT_PUBLIC_API_URL to .env.local and restart.");
  const headers: Record<string, string> = {};
  const t = token();
  if (t) headers.Authorization = `Bearer ${t}`;
  if (opts.body !== undefined) headers["Content-Type"] = "application/json";
  let r: Response;
  try {
    r = await fetch(`${BASE}${path}`, {
      method: opts.method ?? (opts.body !== undefined || opts.form ? "POST" : "GET"),
      headers,
      body: opts.form ?? (opts.body !== undefined ? JSON.stringify(opts.body) : undefined),
      signal: AbortSignal.timeout(opts.timeoutMs ?? 90000),
    });
  } catch {
    throw new ApiError("Cannot reach the ClassMind server. Check that the backend is running.");
  }
  const data = await r.json().catch(() => ({}));
  if (!r.ok) {
    if (r.status === 401 && t) clearSession();
    const d = (data as { detail?: unknown }).detail;
    const msg = typeof d === "string" ? d : Array.isArray(d) ? formError(d) : `Request failed (${r.status}).`;
    throw new ApiError(msg, r.status);
  }
  return data as T;
}

// ---- Auth ----
type AuthResp = { token: string; user: User };
export type SignupResp = AuthResp | { status: "verify"; email: string; message: string };
export const signup = (b: { name: string; email: string; password: string; role: Role; class_name?: string }) => call<SignupResp>("/auth/signup", { body: b });
export const verifyEmail = (email: string, code: string) => call<AuthResp>("/auth/verify", { body: { email, code } });
export const resendVerify = (email: string) => call<{ message: string }>("/auth/resend-verify", { body: { email } });
export const login = (b: { email: string; password: string; role: Role }) => call<AuthResp>("/auth/login", { body: b });
export const logoutApi = () => call<{ status: string }>("/auth/logout", { method: "POST" }).catch(() => null);
export const me = () => call<User>("/me");
export const forgotPassword = (email: string, role: Role) => call<{ message: string }>("/auth/forgot", { body: { email, role } });
export const resetPassword = (email: string, code: string, new_password: string) => call<AuthResp>("/auth/reset", { body: { email, code, new_password } });

// ---- Notes & quizzes ----
export function extractText(file: File) {
  const f = new FormData();
  f.append("file", file);
  return call<{ filename: string; characters: number; figures: number; scanned_pages: number; text: string }>("/extract-text", { form: f, timeoutMs: 300000 });
}
export const generateQuiz = (subject: string, material_text: string, num_questions: number, lang: Lang = "en") =>
  call<Quiz>("/generate-quiz", { body: { subject, material_text: material_text || null, num_questions, lang }, timeoutMs: 150000 });
export const getQuiz = (quizId: string) => call<Quiz>(`/quiz/${encodeURIComponent(quizId)}`);
export const submitAttempt = (quiz_id: string, answers: Record<string, number>, seconds: number) =>
  call<QuizResult>("/submit-attempt", { body: { quiz_id, answers, seconds } });

// ---- Student ----
export const myTests = () => call<{ tests: MyTest[] }>("/me/tests").then((r) => r.tests);
export const myAttempts = () => call<{ attempts: Attempt[]; subjects: SubjectProgress[] }>("/me/attempts");

// ---- Teacher ----
export const assignTest = (b: { title: string; class_name: string; due_date?: string; material_text?: string; num_questions: number; lang: Lang }) =>
  call<AssignResponse>("/assign-test", { body: { ...b, due_date: b.due_date || null, material_text: b.material_text || null } });
export const teacherSummary = () => call<TeacherSummary>("/teacher/summary");
export const teacherTest = (tid: string) => call<TeacherTest>(`/teacher/tests/${tid}`);
export const saveQuestions = (tid: string, questions: EditableQuestion[]) => call<{ status: string }>(`/teacher/tests/${tid}/questions`, { body: { questions }, method: "PUT" });
export const publishTest = (tid: string) => call<AssignResponse>(`/teacher/tests/${tid}/publish`, { method: "POST" });
export const deleteTest = (tid: string) => call<{ status: string }>(`/teacher/tests/${tid}`, { method: "DELETE" });

// ---- Study Companion ----
export const myNotes = () => call<{ notes: Note[] }>("/me/notes").then((r) => r.notes);
export const addNote = (title: string, text: string) => call<{ note_id: string }>("/me/notes", { body: { title, text } });
export const deleteNote = (id: string) => call<{ status: string }>(`/me/notes/${id}`, { method: "DELETE" });
export const askCompanion = (question: string, lang: Lang) => call<CompanionAnswer>("/companion/ask", { body: { question, lang } });

export type ReminderResponse = { students: number; reminded: number; emailed: boolean; automation_configured: boolean; message?: string };
export const sendReminders = (class_name: string) => call<ReminderResponse>("/send-reminders", { body: { class_name } });
export const myGapReport = () => call<{ topics: { topic: string; accuracy: number; status: string }[] }>("/me/gap-report").then((r) => r.topics);

// ---- Courses ----
export const createCourse = (subject: string, material_text: string, lang: Lang) => call<Course>("/courses", { body: { subject, material_text, lang }, timeoutMs: 240000 });
export const myCourses = () => call<{ courses: CourseSummary[] }>("/courses").then((r) => r.courses);
export const getCourse = (id: string) => call<Course>(`/courses/${encodeURIComponent(id)}`);
export const deleteCourse = (id: string) => call<{ status: string }>(`/courses/${encodeURIComponent(id)}`, { method: "DELETE" });
export const courseReport = (id: string) => call<CourseReport>(`/courses/${encodeURIComponent(id)}/report`);

// ---- Weekly AI quizzes ----
export type ScheduleInput = { title: string; class_name: string; material_text: string; weeks: number; weekday: number; time: string; num_questions: number; lang: Lang; start_now: boolean };
export const createSchedule = (b: ScheduleInput) => call<Schedule & { first_release: AssignResponse | null }>("/teacher/schedules", { body: b, timeoutMs: 150000 });
export const mySchedules = () => call<{ schedules: Schedule[] }>("/teacher/schedules").then((r) => r.schedules);
export const runScheduleNow = (id: string) => call<AssignResponse & { schedule: Schedule }>(`/teacher/schedules/${id}/run`, { method: "POST", timeoutMs: 150000 });
export const toggleSchedule = (id: string) => call<Schedule>(`/teacher/schedules/${id}/pause`, { method: "POST" });
export const deleteSchedule = (id: string) => call<{ status: string }>(`/teacher/schedules/${id}`, { method: "DELETE" });
export const classNotes = () => call<{ notes: ClassNotes[] }>("/me/class-notes").then((r) => r.notes);
export const classNotesQuiz = (id: string, week: number | null, num_questions: number, lang: Lang) =>
  call<Quiz>(`/me/class-notes/${id}/quiz`, { body: { week, num_questions, lang }, timeoutMs: 150000 });

// ---- Free voice mock interview (browser voice + Gemini / local AI) ----
export type InterviewTurn = { role: "interviewer" | "student"; text: string };
export type InterviewReply = { say: string; finished: boolean; question_number: number; score_out_of_10: number | null; strengths: string[]; revise_topics: string[]; engine: string };
export const interviewTurn = (b: { subject: string; weak_topics: string; lang: Lang; history: InterviewTurn[] }) =>
  call<InterviewReply>("/interview/turn", { body: b, timeoutMs: 120000 });
