"use client";
// One course: 4 parts unlocked one after another, then the Part 5 final and the subject report.
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import Card from "@/components/Card";
import RichNotes from "@/components/RichNotes";
import TopicChart from "@/components/TopicChart";
import { courseReport, getCourse, getQuiz } from "@/lib/api";
import { save } from "@/lib/session";
import { Course, CourseReport } from "@/lib/types";

// step: "1".."4" = parts, "5" = final assessment, "report" = subject performance
type Step = "1" | "2" | "3" | "4" | "5" | "report";

function firstOpenStep(c: Course): Step {
  const p = c.parts.find((x) => !x.done);
  if (p) return String(p.index) as Step;
  return c.final.done ? "report" : "5";
}

export default function CourseView() {
  const router = useRouter();
  const [id, setId] = useState<string | null>(null);
  const [course, setCourse] = useState<Course | null>(null);
  const [step, setStep] = useState<Step>("1");
  const [report, setReport] = useState<CourseReport | null>(null);
  const [error, setError] = useState("");
  const [opening, setOpening] = useState(false);

  useEffect(() => {
    // Next keeps visited pages alive, so reset per-visit state every time this page is shown
    setOpening(false);
    setReport(null);
    setError("");
    const q = new URLSearchParams(window.location.search);
    const cid = q.get("id");
    setId(cid);
    if (!cid) return setError("No course selected.");
    getCourse(cid)
      .then((c) => {
        setCourse(c);
        const want = q.get("step") as Step | null;
        setStep(want ?? firstOpenStep(c));
      })
      .catch((e) => setError(e.message));
  }, []);

  useEffect(() => {
    if (step === "report" && id && course?.final.done && !report) courseReport(id).then(setReport).catch((e) => setError(e.message));
  }, [step, id, course, report]);

  async function startQuiz(quizId: string, nextStep: Step) {
    if (!course) return;
    setOpening(true);
    try {
      const quiz = await getQuiz(quizId);
      save("quiz", { ...quiz, course_id: course.course_id, course_step: nextStep });
      router.push("/student/quiz");
    } catch (e) {
      setError((e as Error).message);
      setOpening(false);
    }
  }

  if (error) return <p className="text-sm text-red-600">{error} <Link href="/student/courses" className="text-indigo-600">Back to courses</Link></p>;
  if (!course) return <p className="text-sm text-slate-400">Loading course…</p>;

  const steps: { key: Step; label: string; sub: string; unlocked: boolean; done: boolean }[] = [
    ...course.parts.map((p) => ({ key: String(p.index) as Step, label: `Part ${p.index}`, sub: p.title, unlocked: p.unlocked, done: p.done })),
    { key: "5", label: "Part 5", sub: "Final assessment", unlocked: course.final.unlocked, done: course.final.done },
    { key: "report", label: "Report", sub: "Overall performance", unlocked: course.final.done, done: course.final.done },
  ];
  const part = ["1", "2", "3", "4"].includes(step) ? course.parts[Number(step) - 1] : null;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <Link href="/student/courses" className="text-xs text-indigo-600">← All courses</Link>
          <h1 className="text-2xl font-bold">{course.subject}</h1>
          <p className="text-sm text-slate-500">{course.progress}/5 steps done</p>
        </div>
      </div>

      {/* Stepper */}
      <ol className="grid grid-cols-3 gap-2 sm:grid-cols-6">
        {steps.map((s) => (
          <li key={s.key}>
            <button disabled={!s.unlocked} onClick={() => setStep(s.key)}
              className={`w-full rounded-xl border p-2 text-left transition ${step === s.key ? "border-indigo-600 bg-indigo-50" : "border-slate-200 bg-white"} ${s.unlocked ? "hover:border-indigo-400" : "cursor-not-allowed opacity-50"}`}>
              <span className="flex items-center justify-between text-xs font-semibold text-slate-700">
                {s.label}
                <span className={s.done ? "text-emerald-600" : "text-slate-400"}>{s.done ? "✓" : s.unlocked ? "•" : "🔒"}</span>
              </span>
              <span className="block truncate text-[11px] text-slate-500">{s.sub}</span>
            </button>
          </li>
        ))}
      </ol>

      {part && (
        <div className="grid gap-6 lg:grid-cols-3">
          <Card title={`Part ${part.index}: ${part.title}`} className="lg:col-span-2">
            <div className="mb-3 flex flex-wrap gap-1.5">
              {part.key_terms.map((t) => <span key={t} className="rounded-full bg-indigo-50 px-2 py-0.5 text-xs font-medium text-indigo-700">{t}</span>)}
            </div>
            <RichNotes text={part.text} className="max-h-[28rem] overflow-y-auto rounded-lg bg-slate-50 p-4 text-sm leading-relaxed text-slate-800" />
          </Card>
          <Card title="Part check">
            <p className="text-sm text-slate-600">Read the notes, then answer 3 quick questions. Finishing the check unlocks {part.index < 4 ? `Part ${part.index + 1}` : "Part 5, the final assessment"}.</p>
            {part.done && (
              <p className={`mt-3 text-3xl font-extrabold ${part.check_percent! >= 60 ? "text-emerald-600" : "text-red-500"}`}>{part.check_percent}%</p>
            )}
            <button disabled={opening} onClick={() => startQuiz(part.quiz_id, part.index < 4 ? String(part.index + 1) as Step : "5")}
              className="mt-4 w-full rounded-lg bg-indigo-600 py-2 text-sm font-semibold text-white disabled:opacity-60">
              {opening ? "Opening…" : part.done ? "Retake check" : "Start check"}
            </button>
            {part.done && part.index < 4 && (
              <button onClick={() => setStep(String(part.index + 1) as Step)} className="mt-2 w-full rounded-lg border border-slate-300 py-2 text-sm">Go to Part {part.index + 1}</button>
            )}
            {part.done && part.index === 4 && (
              <button onClick={() => setStep("5")} className="mt-2 w-full rounded-lg border border-slate-300 py-2 text-sm">Go to final assessment</button>
            )}
          </Card>
        </div>
      )}

      {step === "5" && (
        <Card title="Part 5 · Final assessment">
          <p className="text-sm text-slate-600">{course.final.questions} questions covering all 4 parts. Your result here counts for 60% of the subject score (the part checks count for 40%).</p>
          <ul className="mt-3 grid gap-2 text-sm sm:grid-cols-2">
            {course.parts.map((p) => (
              <li key={p.index} className="flex justify-between gap-3 rounded-lg border border-slate-200 px-3 py-2">
                <span className="truncate">Part {p.index}: {p.title}</span>
                <span className={p.check_percent !== null && p.check_percent >= 60 ? "text-emerald-600" : "text-red-500"}>{p.check_percent ?? "–"}%</span>
              </li>
            ))}
          </ul>
          {course.final.done && <p className="mt-4 text-sm">Last final score: <strong>{course.final.percent}%</strong></p>}
          <div className="mt-4 flex flex-wrap gap-3">
            <button disabled={opening} onClick={() => startQuiz(course.final.quiz_id, "report")} className="rounded-lg bg-emerald-600 px-5 py-2 text-sm font-semibold text-white disabled:opacity-60">
              {opening ? "Opening…" : course.final.done ? "Retake final assessment" : "Start final assessment"}
            </button>
            {course.final.done && <button onClick={() => setStep("report")} className="rounded-lg border border-slate-300 px-5 py-2 text-sm">See subject performance</button>}
          </div>
        </Card>
      )}

      {step === "report" && (report ? <Report r={report} /> : <p className="text-sm text-slate-400">Building your report…</p>)}
    </div>
  );
}

function Report({ r }: { r: CourseReport }) {
  const gradeColor = r.overall_percent >= 75 ? "text-emerald-600" : r.overall_percent >= 60 ? "text-amber-500" : "text-red-500";
  return (
    <div className="space-y-6">
      <div className="grid gap-4 sm:grid-cols-4">
        <Card className="text-center sm:col-span-2">
          <p className="text-sm text-slate-500">Overall performance · {r.subject}</p>
          <p className={`text-6xl font-extrabold ${gradeColor}`}>{r.overall_percent}%</p>
          <p className="mt-1 text-sm font-semibold text-slate-700">Grade {r.grade}</p>
          <p className="mt-1 text-xs text-slate-400">{r.formula}</p>
        </Card>
        <Card className="text-center">
          <p className="text-sm text-slate-500">Part checks average</p>
          <p className="text-4xl font-bold text-indigo-600">{r.checks_average}%</p>
        </Card>
        <Card className="text-center">
          <p className="text-sm text-slate-500">Final assessment</p>
          <p className="text-4xl font-bold text-indigo-600">{r.final_percent}%</p>
          <p className="text-xs text-slate-400">{r.final_score}/{r.final_total} correct</p>
        </Card>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card title="Score by part">
          <TopicChart data={r.parts.map((p) => ({ topic: `Part ${p.index}`, accuracy: p.score }))} />
        </Card>
        <Card title="Strongest and weakest">
          <div className="space-y-3 text-sm">
            <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3">
              <p className="text-xs font-semibold uppercase text-emerald-700">Strongest</p>
              <p className="font-medium">Part {r.strongest.index}: {r.strongest.title} · {r.strongest.score}%</p>
            </div>
            <div className="rounded-lg border border-red-200 bg-red-50 p-3">
              <p className="text-xs font-semibold uppercase text-red-700">Needs work</p>
              <p className="font-medium">Part {r.weakest.index}: {r.weakest.title} · {r.weakest.score}%</p>
            </div>
            <div>
              <p className="mb-1 font-semibold text-slate-800">What to do next</p>
              <ul className="list-disc space-y-1 pl-5 text-slate-700">{r.recommendations.map((x) => <li key={x}>{x}</li>)}</ul>
            </div>
          </div>
        </Card>
      </div>

      <Card title="Part-wise breakdown">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[520px] text-sm">
            <thead className="text-left text-xs uppercase text-slate-500">
              <tr><th className="py-2">Part</th><th>Check</th><th>In final</th><th>Score</th><th>Status</th></tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {r.parts.map((p) => (
                <tr key={p.index}>
                  <td className="py-2 font-medium">Part {p.index}: {p.title}</td>
                  <td>{p.check_percent}%</td>
                  <td>{p.final_percent ?? "–"}%</td>
                  <td className="font-semibold">{p.score}%</td>
                  <td>
                    <span className={`rounded px-2 py-0.5 text-xs font-semibold ${p.status === "strong" ? "bg-emerald-50 text-emerald-700" : p.status === "ok" ? "bg-amber-50 text-amber-700" : "bg-red-50 text-red-700"}`}>
                      {p.status === "strong" ? "Strong" : p.status === "ok" ? "OK" : "Weak"}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}
