"use client";
// Taking a quiz: one question at a time with its picture, then submit.
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import Card from "@/components/Card";
import QuizImage from "@/components/QuizImage";
import { submitAttempt } from "@/lib/api";
import { load, save } from "@/lib/session";
import { Quiz } from "@/lib/types";

type CourseQuiz = Quiz & { course_id?: string; course_step?: string };

export default function QuizPage() {
  const router = useRouter();
  const [quiz, setQuiz] = useState<CourseQuiz | null | undefined>(undefined);
  const [i, setI] = useState(0);
  const [answers, setAnswers] = useState<Record<string, number>>({});
  const [seconds, setSeconds] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [confirmSkip, setConfirmSkip] = useState(false);

  useEffect(() => {
    // Next keeps visited pages alive: start every quiz fresh
    setQuiz(load<CourseQuiz>("quiz"));
    setI(0); setAnswers({}); setSeconds(0); setBusy(false); setError(""); setConfirmSkip(false);
  }, []);
  useEffect(() => {
    const t = setInterval(() => setSeconds((s) => s + 1), 1000);
    return () => clearInterval(t);
  }, []);

  if (quiz === undefined) return <p className="text-sm text-slate-400">Loading…</p>;
  if (!quiz) return <p className="text-sm text-slate-500">No quiz open. <Link href="/student/practice" className="text-indigo-600">Create one</Link>.</p>;

  const q = quiz.questions[i];
  const last = i === quiz.questions.length - 1;
  const answered = Object.keys(answers).length;
  const mm = String(Math.floor(seconds / 60)).padStart(2, "0");
  const ss = String(seconds % 60).padStart(2, "0");

  async function finish() {
    if (!quiz) return;
    if (answered < quiz.questions.length && !confirmSkip) return setConfirmSkip(true);
    setBusy(true);
    setError("");
    try {
      const result = await submitAttempt(quiz.quiz_id, answers, seconds);
      save("result", { subject: quiz.subject, course_id: quiz.course_id, course_step: quiz.course_step, ...result });
      router.push("/student/result");
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <div className="flex items-center justify-between text-sm text-slate-600">
        <span>{quiz.subject} · Question {i + 1}/{quiz.questions.length}</span>
        <span className="font-mono">{mm}:{ss}</span>
      </div>
      <div className="h-2 rounded-full bg-slate-200">
        <div className="h-2 rounded-full bg-indigo-600" style={{ width: `${((i + 1) / quiz.questions.length) * 100}%` }} />
      </div>
      <Card>
        <p className="mb-1 text-xs font-semibold uppercase text-indigo-600">{q.topic}</p>
        <QuizImage id={q.image} />
        <h2 className="mb-4 text-lg font-semibold">{q.text}</h2>
        <div className="space-y-2">
          {q.options.map((o, idx) => (
            <button key={idx} onClick={() => { setAnswers({ ...answers, [q.id]: idx }); setConfirmSkip(false); }}
              className={`w-full rounded-lg border px-4 py-3 text-left text-sm ${answers[q.id] === idx ? "border-indigo-600 bg-indigo-50 font-medium" : "border-slate-200 hover:bg-slate-50"}`}>
              {o}
            </button>
          ))}
        </div>
      </Card>
      {confirmSkip && <p className="text-sm text-amber-700">{quiz.questions.length - answered} question(s) unanswered. Press Submit again to finish anyway.</p>}
      {error && <p className="text-sm text-red-600">{error}</p>}
      <div className="flex justify-between">
        <button disabled={i === 0} onClick={() => setI(i - 1)} className="rounded-lg border border-slate-300 px-4 py-2 text-sm disabled:opacity-40">Previous</button>
        {last ? (
          <button onClick={finish} disabled={busy} className="rounded-lg bg-emerald-600 px-5 py-2 text-sm font-semibold text-white disabled:opacity-60">{busy ? "Grading…" : "Submit"}</button>
        ) : (
          <button onClick={() => setI(i + 1)} className="rounded-lg bg-slate-900 px-5 py-2 text-sm font-semibold text-white">Next</button>
        )}
      </div>
    </div>
  );
}
