// lib/api.ts - every request from the website to the ClassMind backend goes through this file.
//
// call() adds the login token, sends the request, waits up to `timeoutMs`, and turns server errors
// into a readable message (ApiError). The functions below it are one per backend endpoint.

import { clearSession, token } from "./auth";
import {
  AssignResponse, Attempt, ClassNotes, CompanionAnswer, Course, CourseReport, CourseSummary, EditableQuestion,
  Lang, LibraryFile, Material, MyTest, Note, Quiz, QuizResult, Role, Schedule, SubjectProgress, TeacherSummary, TeacherTest, User,
} from "./types";

// The backend address, from .env.local (e.g. http://172.21.6.155:8000)
const BASE = process.env.NEXT_PUBLIC_API_URL;

const DEFAULT_TIMEOUT = 90_000;   // 90 seconds
const AI_TIMEOUT = 150_000;       // requests where the AI writes questions

export class ApiError extends Error {
  status: number;
  constructor(message: string, status = 0) {
    super(message);
    this.status = status;
  }
}

// ---------------------------------------------------------------------
// Readable messages for form errors from the server
// ---------------------------------------------------------------------

const FIELD_NAMES: Record<string, string> = {
  text: "Notes", material_text: "Notes", title: "Title", subject: "Subject", name: "Name",
  email: "Email", password: "Password", new_password: "Password", class_name: "Class", question: "Question", code: "Code",
};

type FieldError = { loc?: (string | number)[]; type?: string; ctx?: { max_length?: number; min_length?: number } };

// "material_text is too long" -> "Notes is too long (max 200,000 characters)..."
function formError(errors: FieldError[]) {
  const error = errors[0] || {};
  const fieldKey = String(error.loc?.[error.loc.length - 1] ?? "");
  const field = FIELD_NAMES[fieldKey] || "A field";

  if (error.type === "string_too_long") {
    return `${field} is too long (max ${error.ctx?.max_length?.toLocaleString()} characters). Shorten it or split it into parts.`;
  }
  if (error.type === "string_too_short") return `${field} is too short (at least ${error.ctx?.min_length} characters).`;
  if (error.type === "missing") return `${field} is missing.`;
  return "Please check the form: some fields are missing or not valid.";
}

// ---------------------------------------------------------------------
// The one function that talks to the server
// ---------------------------------------------------------------------

type CallOptions = {
  body?: unknown;      // sent as JSON
  form?: FormData;     // sent as a file upload
  method?: string;     // default: POST when there is a body or form, else GET
  timeoutMs?: number;
};

async function call<T>(path: string, options: CallOptions = {}): Promise<T> {
  if (!BASE) throw new ApiError("Backend address is not set. Add NEXT_PUBLIC_API_URL to .env.local and restart.");

  const hasBody = options.body !== undefined;
  const headers: Record<string, string> = {};
  const loginToken = token();
  if (loginToken) headers.Authorization = `Bearer ${loginToken}`;
  if (hasBody) headers["Content-Type"] = "application/json";

  let response: Response;
  try {
    response = await fetch(`${BASE}${path}`, {
      method: options.method ?? (hasBody || options.form ? "POST" : "GET"),
      headers,
      body: options.form ?? (hasBody ? JSON.stringify(options.body) : undefined),
      signal: AbortSignal.timeout(options.timeoutMs ?? DEFAULT_TIMEOUT),
    });
  } catch {
    throw new ApiError("Cannot reach the ClassMind server. Check that the backend is running.");
  }

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    if (response.status === 401 && loginToken) clearSession();   // session expired: sign out
    const detail = (data as { detail?: unknown }).detail;
    let message = `Request failed (${response.status}).`;
    if (typeof detail === "string") message = detail;
    else if (Array.isArray(detail)) message = formError(detail);
    throw new ApiError(message, response.status);
  }
  return data as T;
}

// ---------------------------------------------------------------------
// Accounts
// ---------------------------------------------------------------------

type AuthResp = { token: string; user: User };
export type SignupResp = AuthResp | { status: "verify"; email: string; message: string };

export const signup = (b: { name: string; email: string; password: string; role: Role; class_name?: string }) =>
  call<SignupResp>("/auth/signup", { body: b });
export const verifyEmail = (email: string, code: string) => call<AuthResp>("/auth/verify", { body: { email, code } });
export const resendVerify = (email: string) => call<{ message: string }>("/auth/resend-verify", { body: { email } });
export const login = (b: { email: string; password: string; role: Role }) => call<AuthResp>("/auth/login", { body: b });
export const logoutApi = () => call<{ status: string }>("/auth/logout", { method: "POST" }).catch(() => null);
export const me = () => call<User>("/me");
export const forgotPassword = (email: string, role: Role) => call<{ message: string }>("/auth/forgot", { body: { email, role } });
export const resetPassword = (email: string, code: string, new_password: string) =>
  call<AuthResp>("/auth/reset", { body: { email, code, new_password } });

// ---------------------------------------------------------------------
// Notes and quizzes
// ---------------------------------------------------------------------

// Upload a PDF / photo / text file; the server returns the notes as text (may take a while for scans).
export function extractText(file: File) {
  const form = new FormData();
  form.append("file", file);
  return call<{ filename: string; characters: number; figures: number; scanned_pages: number; text: string }>(
    "/extract-text", { form, timeoutMs: 300_000 });
}

export const generateQuiz = (subject: string, material_text: string, num_questions: number, lang: Lang = "en") =>
  call<Quiz>("/generate-quiz", { body: { subject, material_text: material_text || null, num_questions, lang }, timeoutMs: AI_TIMEOUT });
export const getQuiz = (quizId: string) => call<Quiz>(`/quiz/${encodeURIComponent(quizId)}`);
export const submitAttempt = (quiz_id: string, answers: Record<string, number>, seconds: number) =>
  call<QuizResult>("/submit-attempt", { body: { quiz_id, answers, seconds } });

// ---------------------------------------------------------------------
// Student progress
// ---------------------------------------------------------------------

export const myTests = () => call<{ tests: MyTest[] }>("/me/tests").then((r) => r.tests);
export const myAttempts = () => call<{ attempts: Attempt[]; subjects: SubjectProgress[] }>("/me/attempts");
export const clearPracticeHistory = () => call<{ removed: number }>("/me/attempts/practice", { method: "DELETE" });
export const myGapReport = () =>
  call<{ topics: { topic: string; accuracy: number; status: string }[] }>("/me/gap-report").then((r) => r.topics);

// ---------------------------------------------------------------------
// Teacher: tests and reminders
// ---------------------------------------------------------------------

export const assignTest = (b: { title: string; class_name: string; due_date?: string; material_text?: string; num_questions: number; lang: Lang }) =>
  call<AssignResponse>("/assign-test", { body: { ...b, due_date: b.due_date || null, material_text: b.material_text || null } });
export const teacherSummary = () => call<TeacherSummary>("/teacher/summary");
export const teacherTest = (tid: string) => call<TeacherTest>(`/teacher/tests/${tid}`);
export const saveQuestions = (tid: string, questions: EditableQuestion[]) =>
  call<{ status: string }>(`/teacher/tests/${tid}/questions`, { body: { questions }, method: "PUT" });
export const publishTest = (tid: string) => call<AssignResponse>(`/teacher/tests/${tid}/publish`, { method: "POST" });
export const deleteTest = (tid: string) => call<{ status: string }>(`/teacher/tests/${tid}`, { method: "DELETE" });

export type ReminderResponse = { students: number; reminded: number; emailed: boolean; automation_configured: boolean; message?: string };
export const sendReminders = (class_name: string) => call<ReminderResponse>("/send-reminders", { body: { class_name } });

// ---------------------------------------------------------------------
// Saved notes and the Study Companion
// ---------------------------------------------------------------------

export const myNotes = () => call<{ notes: Note[] }>("/me/notes").then((r) => r.notes);
export const getMyNote = (id: string) => call<{ note_id: string; title: string; text: string }>(`/me/notes/${id}`);
export const addNote = (title: string, text: string) => call<{ note_id: string }>("/me/notes", { body: { title, text } });
export const deleteNote = (id: string) => call<{ status: string }>(`/me/notes/${id}`, { method: "DELETE" });
export const askCompanion = (question: string, lang: Lang) => call<CompanionAnswer>("/companion/ask", { body: { question, lang } });

// ---------------------------------------------------------------------
// Courses
// ---------------------------------------------------------------------

export const createCourse = (subject: string, material_text: string, lang: Lang) =>
  call<Course>("/courses", { body: { subject, material_text, lang }, timeoutMs: 240_000 });
export const myCourses = () => call<{ courses: CourseSummary[] }>("/courses").then((r) => r.courses);
export const getCourse = (id: string) => call<Course>(`/courses/${encodeURIComponent(id)}`);
export const deleteCourse = (id: string) => call<{ status: string }>(`/courses/${encodeURIComponent(id)}`, { method: "DELETE" });
export const courseReport = (id: string) => call<CourseReport>(`/courses/${encodeURIComponent(id)}/report`);

// ---------------------------------------------------------------------
// Weekly AI quizzes (teacher) and class notes (student)
// ---------------------------------------------------------------------

export type ScheduleInput = {
  title: string; class_name: string; material_text: string; weeks: number; weekday: number;
  time: string; num_questions: number; lang: Lang; start_now: boolean;
};
export const createSchedule = (b: ScheduleInput) =>
  call<Schedule & { first_release: AssignResponse | null }>("/teacher/schedules", { body: b, timeoutMs: AI_TIMEOUT });
export const mySchedules = () => call<{ schedules: Schedule[] }>("/teacher/schedules").then((r) => r.schedules);
export const runScheduleNow = (id: string) =>
  call<AssignResponse & { schedule: Schedule }>(`/teacher/schedules/${id}/run`, { method: "POST", timeoutMs: AI_TIMEOUT });
export const toggleSchedule = (id: string) => call<Schedule>(`/teacher/schedules/${id}/pause`, { method: "POST" });
export const deleteSchedule = (id: string) => call<{ status: string }>(`/teacher/schedules/${id}`, { method: "DELETE" });

export const classNotes = () => call<{ notes: ClassNotes[] }>("/me/class-notes").then((r) => r.notes);
export const classNotesQuiz = (id: string, week: number | null, num_questions: number, lang: Lang) =>
  call<Quiz>(`/me/class-notes/${id}/quiz`, { body: { week, num_questions, lang }, timeoutMs: AI_TIMEOUT });

// ---------------------------------------------------------------------
// Teacher: subject notes shared with a class
// ---------------------------------------------------------------------

export const addMaterial = (title: string, class_name: string, material_text: string) =>
  call<{ material_id: string; parts: number; students: number }>("/teacher/materials", { body: { title, class_name, material_text } });
export const myMaterials = () => call<{ materials: Material[] }>("/teacher/materials").then((r) => r.materials);
export const getMaterial = (id: string) =>
  call<{ material_id: string; title: string; class_name: string; text: string }>(`/teacher/materials/${id}`);
export const deleteMaterial = (id: string) => call<{ status: string }>(`/teacher/materials/${id}`, { method: "DELETE" });

// ---------------------------------------------------------------------
// Viva and interview (free voice mode)
// ---------------------------------------------------------------------

export type InterviewMode = "viva" | "interview";
export type InterviewTurn = { role: "interviewer" | "student"; text: string };
export type InterviewReply = {
  say: string; finished: boolean; question_number: number; total: number;
  score_out_of_10: number | null; strengths: string[]; revise_topics: string[]; engine: string;
};

// Notes or a resume -> a short brief the examiner asks from
export const interviewPrepare = (b: { mode: InterviewMode; text: string; subject?: string; role?: string }) =>
  call<{ context: string; source: "ai" | "text" }>("/interview/prepare", { body: b, timeoutMs: AI_TIMEOUT });

// One examiner turn: send the conversation so far, get what the examiner says next
export const interviewTurn = (b: {
  subject: string; weak_topics: string; lang: Lang; mode: InterviewMode; level: number;
  context: string; role: string; history: InterviewTurn[];
}) => call<InterviewReply>("/interview/turn", { body: b, timeoutMs: 120_000 });

// ---------------------------------------------------------------------
// Library: files saved on the server (teachers share with a class; students' files are private)
// ---------------------------------------------------------------------

export type UploadedFile = LibraryFile & { figures: number; scanned_pages: number; text: string; students: number; emailed: boolean };

export function uploadToLibrary(file: File, info: { title?: string; kind?: string; subject?: string; class_name?: string } = {}) {
  const form = new FormData();
  form.append("file", file);
  form.append("title", info.title ?? "");
  form.append("kind", info.kind ?? "Notes");
  form.append("subject", info.subject ?? "");
  form.append("class_name", info.class_name ?? "");
  return call<UploadedFile>("/library", { form, timeoutMs: 300_000 });
}
export const libraryFiles = () => call<{ files: LibraryFile[]; kinds: string[] }>("/library");
export const libraryText = (id: string) => call<{ file_id: string; title: string; text: string }>(`/library/${id}/text`);
export const deleteLibraryFile = (id: string) => call<{ status: string }>(`/library/${id}`, { method: "DELETE" });

// Downloads need the login token, so fetch the file and hand it to the browser as a download.
export async function downloadLibraryFile(id: string, filename: string) {
  if (!BASE) throw new ApiError("Backend address is not set.");
  const loginToken = token();
  const response = await fetch(`${BASE}/library/${id}/download`, {
    headers: loginToken ? { Authorization: `Bearer ${loginToken}` } : {},
  });
  if (!response.ok) throw new ApiError("Could not download this file.", response.status);
  const url = URL.createObjectURL(await response.blob());
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

// Written review of a viva / interview: each question judged correct / partly correct / wrong, with marks and the model answer
export type ReviewedQuestion = {
  question: string; your_answer: string; verdict: "correct" | "partly correct" | "wrong"; marks: number;
  what_was_right: string; what_was_missing: string; model_answer: string;
};
export type InterviewReview = {
  mode: InterviewMode; level: number; answered: number; total: number; overall_score: number;
  correct: number; partly: number; wrong: number; questions: ReviewedQuestion[];
  strengths: string[]; improve: string[]; summary: string;
  lagged?: LaggedArea[];      // where the student lagged: area, what went wrong, how to fix it
};
export type LaggedArea = { area: string; issue: string; fix: string };
export const interviewReview = (b: {
  subject: string; lang: Lang; mode: InterviewMode; level: number; context: string; role: string; history: InterviewTurn[];
}) => call<InterviewReview>("/interview/review", { body: b, timeoutMs: AI_TIMEOUT });

// Past viva / interview report cards (saved automatically, newest first)
export type HistoryItem = { id: string; mode: InterviewMode; level: number; subject: string; voice: string; created: string; review: InterviewReview };
export const interviewHistory = () => call<{ history: HistoryItem[] }>("/interview/history").then((r) => r.history);
export const saveInterviewReview = (b: { mode: InterviewMode; level: number; subject: string; review: InterviewReview }) =>
  call<{ id: string }>("/interview/history", { body: b });
export const deleteInterviewReview = (id: string) => call<{ status: string }>(`/interview/history/${id}`, { method: "DELETE" });
export const clearInterviewHistory = () => call<{ removed: number }>("/interview/history", { method: "DELETE" });
