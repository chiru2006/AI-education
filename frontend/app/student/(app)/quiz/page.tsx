"use client";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import Card from "@/components/Card";
import { submitAttempt } from "@/lib/api";
import { mockQuiz } from "@/lib/mockData";
import { load, save } from "@/lib/session";
import { Quiz } from "@/lib/types";

export default function QuizPage() {
  const router = useRouter();
  const [quiz, setQuiz] = useState<Quiz>(mockQuiz);
  const [i, setI] = useState(0);
  const [answers, setAnswers] = useState<Record<string, number>>({});
  const [seconds, setSeconds] = useState(0);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const q = load<Quiz>("quiz");
    if (q) setQuiz(q);
  }, []);

  useEffect(() => {
    const t = setInterval(() => setSeconds((s) => s + 1), 1000);
    return () => clearInterval(t);
  }, []);

  const q = quiz.questions[i];
  const last = i === quiz.questions.length - 1;
  const mm = String(Math.floor(seconds / 60)).padStart(2, "0");
  const ss = String(seconds % 60).padStart(2, "0");

  async function finish() {
    setBusy(true);
    const result = await submitAttempt(quiz, answers);
    save("result", { subject: quiz.subject, ...result });
    router.push("/student/result");
  }

  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <div className="flex items-center justify-between text-sm text-slate-600">
        <span>
          {quiz.subject} · Question {i + 1}/{quiz.questions.length}
        </span>
        <span className="font-mono">{mm}:{ss}</span>
      </div>
      <div className="h-2 rounded-full bg-slate-200">
        <div className="h-2 rounded-full bg-indigo-600" style={{ width: `${((i + 1) / quiz.questions.length) * 100}%` }} />
      </div>

      <Card>
        <p className="mb-1 text-xs font-semibold uppercase text-indigo-600">{q.topic}</p>
        <h2 className="mb-4 text-lg font-semibold">{q.text}</h2>
        <div className="space-y-2">
          {q.options.map((o, idx) => (
            <button
              key={o}
              onClick={() => setAnswers({ ...answers, [q.id]: idx })}
              className={`w-full rounded-lg border px-4 py-3 text-left text-sm ${
                answers[q.id] === idx ? "border-indigo-600 bg-indigo-50 font-medium" : "border-slate-200 hover:bg-slate-50"
              }`}
            >
              {o}
            </button>
          ))}
        </div>
      </Card>

      <div className="flex justify-between">
        <button disabled={i === 0} onClick={() => setI(i - 1)} className="rounded-lg border border-slate-300 px-4 py-2 text-sm disabled:opacity-40">
          Previous
        </button>
        {last ? (
          <button onClick={finish} disabled={busy} className="rounded-lg bg-emerald-600 px-5 py-2 text-sm font-semibold text-white disabled:opacity-60">
            {busy ? "Grading…" : "Submit"}
          </button>
        ) : (
          <button onClick={() => setI(i + 1)} className="rounded-lg bg-slate-900 px-5 py-2 text-sm font-semibold text-white">
            Next
          </button>
        )}
      </div>
    </div>
  );
}
