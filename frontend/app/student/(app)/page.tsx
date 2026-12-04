"use client";
// Student dashboard: assigned tests, scores per subject and weak topics.
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import Card from "@/components/Card";
import { clearPracticeHistory, getQuiz, myAttempts, myTests } from "@/lib/api";
import { currentUser } from "@/lib/auth";
import { save } from "@/lib/session";
import { Attempt, MyTest, SubjectProgress } from "@/lib/types";

export default function StudentDashboard() {
  const router = useRouter();
  const user = currentUser();
  const [tests, setTests] = useState<MyTest[] | null>(null);
  const [attempts, setAttempts] = useState<Attempt[] | null>(null);
  const [subjects, setSubjects] = useState<SubjectProgress[]>([]);
  const [error, setError] = useState("");
  const [opening, setOpening] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);

  function loadAttempts() {
    myAttempts().then((r) => { setAttempts(r.attempts); setSubjects(r.subjects); }).catch((e) => setError(e.message));
  }

  useEffect(() => {
    setOpening(null);
    myTests().then(setTests).catch((e) => setError(e.message));
    loadAttempts();
  }, []);

  // Delete only your own practice quizzes. Teacher tests and course progress stay.
  async function clearPractice() {
    if (!confirm("Clear your practice quiz history? Tests set by teachers and course progress are kept.")) return;
    try {
      await clearPracticeHistory();
      loadAttempts();
    } catch (e) { setError((e as Error).message); }
  }

  async function start(t: MyTest) {
    setOpening(t.test_id);
    try {
      save("quiz", await getQuiz(t.quiz_id));
      router.push("/student/quiz");
    } catch (e) {
      setError((e as Error).message);
      setOpening(null);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">Welcome back, {user?.name}</h1>
          <p className="text-sm text-slate-500">Class: {user?.class_name}</p>
        </div>
        <Link href="/student/practice" className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700">+ New practice quiz</Link>
      </div>
      {error && <p className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}

      <div className="grid gap-6 md:grid-cols-2">
        <Card title="Assigned by teachers">
          {tests === null ? <p className="text-sm text-slate-400">Loading…</p> : tests.length === 0 ? (
            <p className="text-sm text-slate-500">No tests assigned to your class yet.</p>
          ) : (
            <ul className="divide-y divide-slate-100">
              {tests.map((t) => (
                <li key={t.test_id} className="flex items-center justify-between py-2 text-sm">
                  <div>
                    <p className="font-medium">{t.title}</p>
                    <p className="text-slate-500">{t.teacher && `${t.teacher} · `}Due {t.due_date || "anytime"}</p>
                  </div>
                  {t.done ? (
                    <span className="rounded-md bg-emerald-50 px-3 py-1 text-xs font-semibold text-emerald-700">Done {t.score}/{t.total}</span>
                  ) : (
                    <button onClick={() => start(t)} disabled={opening === t.test_id} className="rounded-md bg-slate-900 px-3 py-1 text-xs font-semibold text-white disabled:opacity-60">
                      {opening === t.test_id ? "Opening…" : "Start"}
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card title="Recent scores">
          {attempts === null ? <p className="text-sm text-slate-400">Loading…</p> : attempts.length === 0 ? (
            <p className="text-sm text-slate-500">No attempts yet. Start with a practice quiz.</p>
          ) : (
            <div className="space-y-3 text-sm">
              <ul className="space-y-2">
                {(showAll ? attempts : attempts.slice(0, 6)).map((a, i) => (
                  <li key={i} className="flex items-center justify-between">
                    <span>{a.subject}{a.test_id ? " (test)" : a.course_id ? " (course)" : " (practice)"}</span>
                    <span className="font-semibold">{a.score}/{a.total}</span>
                  </li>
                ))}
              </ul>
              <div className="flex flex-wrap gap-3 text-xs font-medium">
                {attempts.length > 6 && (
                  <button onClick={() => setShowAll(!showAll)} className="text-indigo-600">{showAll ? "Show fewer" : `Show all ${attempts.length}`}</button>
                )}
                {attempts.some((a) => !a.test_id && !a.course_id) && (
                  <button onClick={clearPractice} className="text-red-600">Clear practice history</button>
                )}
                <Link href="/student/interview" className="text-slate-500">Viva &amp; interview history →</Link>
              </div>
            </div>
          )}
        </Card>
      </div>

      <Card title="My subjects">
        {subjects.length === 0 ? (
          <p className="text-sm text-slate-500">Your average score per subject appears here after your first quiz.</p>
        ) : (
          <div className="space-y-4">
            {subjects.map((s) => (
              <div key={s.subject}>
                <div className="mb-1 flex justify-between text-sm">
                  <span>{s.subject}</span>
                  <span className="text-slate-500">{s.average}% avg · {s.attempts} quiz{s.attempts === 1 ? "" : "zes"}</span>
                </div>
                <div className="h-2 rounded-full bg-slate-100">
                  <div className={`h-2 rounded-full ${s.average < 60 ? "bg-red-500" : "bg-indigo-500"}`} style={{ width: `${s.average}%` }} />
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>
    </div>
  );
}
