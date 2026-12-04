// Shapes of the data the backend sends (quizzes, courses, notes, tests ...), shared by all pages.
export type Role = "student" | "teacher";
export type User = { email: string; name: string; role: Role; class_name?: string | null };

export type Question = { id: string; text: string; options: string[]; topic: string; image?: string | null };
export type Quiz = { quiz_id: string; subject: string; source: "ai" | "notes"; questions: Question[] };

export type TopicScore = { topic: string; accuracy: number; status?: "weak" | "strong" };
export type ReviewItem = {
  text: string; chosen: string | null; correct: string; ok: boolean; topic: string; image?: string | null;
  explanation?: string; evidence?: string;   // why the answer is right, and the line from the notes that proves it
};
export type QuizResult = { score: number; total: number; percent: number; topics: TopicScore[]; review: ReviewItem[] };

export type MyTest = { test_id: string; title: string; quiz_id: string; due_date?: string | null; teacher: string; done: boolean; score?: number | null; total?: number | null };
export type Attempt = { subject: string; quiz_id: string; test_id?: string | null; course_id?: string | null; score: number; total: number; at: string };
export type SubjectProgress = { subject: string; average: number; attempts: number };

export type AssignResponse = { test_id: string; quiz_id: string; status: string; students: number; emailed: boolean; automation_configured: boolean };
export type TeacherSummary = {
  tests: { test_id: string; title: string; class_name: string; due_date?: string | null; status: string; submitted: number; class_size: number }[];
  submissions: number;
  average: number;
  topics: TopicScore[];
  results: { student: string; test: string; score: number; total: number; at: string }[];
};

export type Lang = "en" | "kn" | "hi";
export const LANGS: { value: Lang; label: string }[] = [
  { value: "en", label: "English" },
  { value: "kn", label: "ಕನ್ನಡ Kannada" },
  { value: "hi", label: "हिन्दी Hindi" },
];
export type EditableQuestion = {
  id: string; topic: string; text: string; options: string[]; answer_index: number; image?: string | null;
  explanation?: string; evidence?: string;
};
export type TeacherTest = { test_id: string; title: string; class_name: string; due_date?: string | null; status: string; source: string; questions: EditableQuestion[] };
export type Note = { note_id: string; title: string; characters: number; created: string };
export type CompanionAnswer = { answer: string | null; mode: "ai" | "notes" | "none"; sources: { source: string; heading: string; text: string }[] };

// ---- Courses (subject PDF -> 4 parts + final assessment) ----
export type CoursePart = { index: number; title: string; key_terms: string[]; text: string; quiz_id: string; unlocked: boolean; done: boolean; check_percent: number | null };
export type Course = {
  course_id: string; subject: string; lang: Lang; created: string; source: string; parts: CoursePart[];
  final: { quiz_id: string; unlocked: boolean; done: boolean; percent: number | null; questions: number };
  progress: number;
};
export type CourseSummary = { course_id: string; subject: string; created: string; progress: number; final_percent: number | null; parts: string[] };
export type CourseReportPart = { index: number; title: string; check_percent: number; final_percent: number | null; score: number; status: "strong" | "ok" | "weak"; key_terms: string[] };
export type CourseReport = {
  course_id: string; subject: string; parts: CourseReportPart[]; checks_average: number; final_percent: number; final_score: number; final_total: number;
  overall_percent: number; grade: string; strongest: { index: number; title: string; score: number }; weakest: { index: number; title: string; score: number };
  recommendations: string[]; formula: string;
};

// ---- Weekly AI quizzes ----
export type Schedule = {
  schedule_id: string; title: string; class_name: string; weeks: number; weekday: number; day: string; time: string;
  num_questions: number; lang: Lang; status: "active" | "paused" | "done"; released: number; next_run: string | null;
  parts: { week: number; title: string }[]; tests: { week: number; test_id: string; title: string }[]; last_error?: string | null;
};
export type ClassNotes = {
  notes_id: string; kind?: "notes" | "weekly"; title: string; teacher: string; weeks: number; released: number; status: string; next_quiz: string | null; day: string; time: string;
  parts: { week: number; title: string; key_terms: string[]; text: string }[];
};

// ---- Teacher subject notes ----
export type Material = { material_id: string; title: string; class_name: string; parts: string[]; characters: number; figures: number; created: string };

// A file saved in the library (notes, lab manual, question paper ...)
export type LibraryFile = {
  file_id: string; title: string; kind: string; subject: string; class_name: string; shared: boolean;
  filename: string; size: number; owner_name: string; owner_role: Role; mine: boolean;
  has_text: boolean; characters: number; created: string;
};
