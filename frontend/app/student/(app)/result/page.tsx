"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import Card from "@/components/Card";
import TopicChart from "@/components/TopicChart";
import { load } from "@/lib/session";
import { QuizResult } from "@/lib/types";

type Stored = QuizResult & { subject: string };

const fallback: Stored = {
  subject: "Database Management Systems",
  score: 4,
  total: 6,
  percent: 67,
  topics: [
    { topic: "Transactions", accuracy: 50, status: "weak" },
    { topic: "Normalization", accuracy: 50, status: "weak" },
    { topic: "SQL", accuracy: 100, status: "strong" },
  ],
};

export default function Result() {
  const [r, setR] = useState<Stored>(fallback);
  useEffect(() => {
    const s = load<Stored>("result");
    if (s) setR(s);
  }, []);

  const weak = r.topics.filter((t) => t.status === "weak");

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold">Your result · {r.subject}</h1>
      <div className="grid gap-6 md:grid-cols-3">
        <Card className="text-center">
          <p className="text-sm text-slate-500">Score</p>
          <p className="text-5xl font-extrabold text-indigo-600">
            {r.score}/{r.total}
          </p>
          <p className="mt-1 text-sm text-slate-500">{r.percent}%</p>
        </Card>
        <Card title="Gap report" className="md:col-span-2">
          <TopicChart data={r.topics} />
        </Card>
      </div>

      <Card title="What to revise next">
        {weak.length === 0 ? (
          <p className="text-sm text-slate-600">Great work, no weak topics this time. Try a harder quiz!</p>
        ) : (
          <ul className="list-disc space-y-1 pl-5 text-sm text-slate-700">
            {weak.map((t) => (
              <li key={t.topic}>
                <strong>{t.topic}</strong> ({t.accuracy}% accuracy): revise this topic and retake a short quiz.
              </li>
            ))}
          </ul>
        )}
        <div className="mt-4 flex gap-3">
          <Link href="/student/practice" className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white">
            Practice again
          </Link>
          <Link href="/student" className="rounded-lg border border-slate-300 px-4 py-2 text-sm">
            Back to dashboard
          </Link>
        </div>
      </Card>
    </div>
  );
}
