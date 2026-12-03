import { mockQuiz } from "./mockData";
import { Quiz, QuizResult } from "./types";

const BASE = process.env.NEXT_PUBLIC_API_URL; // e.g. http://localhost:8000

// If NEXT_PUBLIC_API_URL is not set (or the backend is down) we fall back to mock data,
// so the UI always works for development and for the demo.

export async function generateQuiz(subject: string, material?: string): Promise<Quiz> {
  if (BASE) {
    try {
      const r = await fetch(`${BASE}/generate-quiz`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ subject, material_text: material, num_questions: 6 }),
      });
      if (r.ok) return await r.json();
    } catch {}
  }
  return { ...mockQuiz, subject: subject || mockQuiz.subject };
}

export function gradeLocally(quiz: Quiz, answers: Record<string, number>): QuizResult {
  const stats: Record<string, { c: number; t: number }> = {};
  let score = 0;
  for (const q of quiz.questions) {
    stats[q.topic] ??= { c: 0, t: 0 };
    stats[q.topic].t += 1;
    if (answers[q.id] === q.answer_index) {
      score += 1;
      stats[q.topic].c += 1;
    }
  }
  const total = quiz.questions.length;
  const topics = Object.entries(stats)
    .map(([topic, s]) => {
      const accuracy = Math.round((100 * s.c) / s.t);
      return { topic, accuracy, status: (accuracy < 60 ? "weak" : "strong") as "weak" | "strong" };
    })
    .sort((a, b) => a.accuracy - b.accuracy);
  return { score, total, percent: Math.round((100 * score) / total), topics };
}

export async function submitAttempt(
  quiz: Quiz,
  answers: Record<string, number>,
  studentId = "demo-student"
): Promise<QuizResult> {
  if (BASE && quiz.quiz_id !== "demo") {
    try {
      const r = await fetch(`${BASE}/submit-attempt`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ student_id: studentId, quiz_id: quiz.quiz_id, answers }),
      });
      if (r.ok) {
        const s = await r.json();
        const g = await fetch(`${BASE}/gap-report/${studentId}`);
        const gap = g.ok ? await g.json() : { topics: [] };
        return { ...s, topics: gap.topics };
      }
    } catch {}
  }
  return gradeLocally(quiz, answers);
}
