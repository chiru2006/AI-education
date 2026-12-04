"use client";
// Quiz result: score, accuracy per topic and the answer review.
import Link from "next/link";
import { useEffect, useState } from "react";
import Card from "@/components/Card";
import QuizImage from "@/components/QuizImage";
import TopicChart from "@/components/TopicChart";
import { load } from "@/lib/session";
import { QuizResult } from "@/lib/types";

type Stored = QuizResult & { subject: string; course_id?: string; course_step?: string };

export default function Result() {
  const [r, setR] = useState<Stored | null | undefined>(undefined);
  useEffect(() => { setR(load<Stored>("result")); }, []);

  if (r === undefined) return <p className="text-sm text-slate-400">Loading…</p>;
  if (!r) return <p className="text-sm text-slate-500">No result yet. <Link href="/student/practice" className="text-indigo-600">Take a quiz</Link>.</p>;

  const weak = r.topics.filter((t) => t.status === "weak");
  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold">Your result · {r.subject}</h1>
      <div className="grid gap-6 md:grid-cols-3">
        <Card className="flex flex-col items-center justify-center text-center">
          <p className="text-sm text-slate-500">Score</p>
          <p className="text-5xl font-extrabold text-indigo-600">{r.score}/{r.total}</p>
          <p className="mt-1 text-sm text-slate-500">{r.percent}%</p>
        </Card>
        <Card title="Gap report" className="md:col-span-2">
          <TopicChart data={r.topics} />
        </Card>
      </div>

      <Card title="What to revise next">
        {weak.length === 0 ? (
          <p className="text-sm text-slate-600">No weak topics this time. Try a harder quiz.</p>
        ) : (
          <ul className="list-disc space-y-1 pl-5 text-sm text-slate-700">
            {weak.map((t) => <li key={t.topic}><strong>{t.topic}</strong> ({t.accuracy}% correct): revise this topic, then practise it again.</li>)}
          </ul>
        )}
        <div className="mt-4 flex gap-3">
          {r.course_id ? (
            <Link href={`/student/courses/view?id=${r.course_id}${r.course_step ? `&step=${r.course_step}` : ""}`} className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white">
              {r.course_step === "report" ? "See subject performance" : "Continue course"}
            </Link>
          ) : (
            <Link href="/student/practice" className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white">Practice again</Link>
          )}
          <Link href="/student" className="rounded-lg border border-slate-300 px-4 py-2 text-sm">Back to dashboard</Link>
        </div>
      </Card>

      <Card title="Answer review">
        <ol className="space-y-3 text-sm">
          {r.review.map((x, i) => (
            <li key={i} className={`rounded-lg border p-3 ${x.ok ? "border-emerald-200 bg-emerald-50" : "border-red-200 bg-red-50"}`}>
              <QuizImage id={x.image} small />
              <p className="font-medium">{i + 1}. {x.text}</p>
              <p className="mt-1">
                {x.ok ? <span className="text-emerald-700">Correct: {x.correct}</span> : (
                  <><span className="text-red-700">Your answer: {x.chosen ?? "not answered"}</span> · <span className="text-emerald-700">Correct: {x.correct}</span></>
                )}
              </p>
              {x.explanation && <p className="mt-1 text-slate-700"><span className="font-medium">Why:</span> {x.explanation}</p>}
              {x.evidence && <p className="mt-1 border-l-2 border-slate-300 pl-2 text-xs italic text-slate-600">From your notes: “{x.evidence}”</p>}
            </li>
          ))}
        </ol>
      </Card>
    </div>
  );
}
