"use client";
// The written review after a viva / interview: overall score, and for every question
// your answer, the verdict (correct / partly correct / wrong), marks, what was missing and the correct answer.
import { InterviewReview } from "@/lib/api";

const STYLE = {
  "correct": "border-emerald-200 bg-emerald-50 text-emerald-700",
  "partly correct": "border-amber-200 bg-amber-50 text-amber-700",
  "wrong": "border-red-200 bg-red-50 text-red-700",
};

export default function InterviewReport({ review }: { review: InterviewReview }) {
  return (
    <div className="space-y-4 text-sm">
      <div className="flex flex-wrap items-center gap-4 rounded-xl border border-indigo-200 bg-indigo-50 p-4">
        <p className="text-4xl font-extrabold text-indigo-700">{review.overall_score}<span className="text-lg text-indigo-400">/10</span></p>
        <div className="space-y-1">
          <p className="font-semibold text-slate-800">Final score · {review.answered} of {review.total} questions answered</p>
          <p className="text-slate-600">
            <span className="text-emerald-700">{review.correct} correct</span> ·{" "}
            <span className="text-amber-700">{review.partly} partly correct</span> ·{" "}
            <span className="text-red-700">{review.wrong} wrong</span>
          </p>
        </div>
      </div>
      {review.summary && <p className="text-slate-700">{review.summary}</p>}

      {/* where you lagged and what to do about it, shown first so it is not missed */}
      {(review.lagged?.length ?? 0) > 0 ? (
        <div className="rounded-xl border border-red-200 bg-red-50/60 p-4">
          <p className="font-semibold text-red-800">Where you lagged · what to improve</p>
          <ol className="mt-2 space-y-2">
            {review.lagged!.map((l, i) => (
              <li key={i} className="rounded-lg bg-white p-3">
                <p className="font-semibold text-slate-800">{i + 1}. {l.area}</p>
                {l.issue && <p className="mt-1 text-red-700"><strong>What went wrong:</strong> {l.issue}</p>}
                {l.fix && <p className="mt-1 text-emerald-800"><strong>How to improve:</strong> {l.fix}</p>}
              </li>
            ))}
          </ol>
        </div>
      ) : review.questions.length > 0 && review.wrong + review.partly === 0 ? (
        <p className="rounded-lg bg-emerald-50 p-3 text-emerald-800">No weak areas in this session. Try the next level.</p>
      ) : null}

      <ol className="space-y-3">
        {review.questions.map((q, i) => (
          <li key={i} className={`rounded-lg border p-3 ${STYLE[q.verdict].split(" ").slice(0, 2).join(" ")}`}>
            <div className="flex flex-wrap items-start justify-between gap-2">
              <p className="font-medium text-slate-800">{i + 1}. {q.question}</p>
              <span className={`rounded-full border px-2 py-0.5 text-xs font-semibold capitalize ${STYLE[q.verdict]}`}>{q.verdict} · {q.marks}/10</span>
            </div>
            <p className="mt-1 text-slate-600"><strong>Your answer:</strong> {q.your_answer}</p>
            {q.what_was_right && <p className="mt-1 text-emerald-700"><strong>Right:</strong> {q.what_was_right}</p>}
            {q.what_was_missing && <p className="mt-1 text-red-700"><strong>Wrong or missing:</strong> {q.what_was_missing}</p>}
            {q.model_answer && <p className="mt-1 border-l-2 border-slate-300 pl-2 text-slate-700"><strong>Correct answer:</strong> {q.model_answer}</p>}
          </li>
        ))}
      </ol>

      {(review.strengths.length > 0 || review.improve.length > 0) && (
        <div className="grid gap-3 sm:grid-cols-2">
          {review.strengths.length > 0 && <div className="rounded-lg bg-emerald-50 p-3"><p className="font-semibold text-emerald-800">Strengths</p><ul className="mt-1 list-disc pl-5 text-emerald-900">{review.strengths.map((s) => <li key={s}>{s}</li>)}</ul></div>}
          {review.improve.length > 0 && <div className="rounded-lg bg-amber-50 p-3"><p className="font-semibold text-amber-800">Improve first</p><ul className="mt-1 list-disc pl-5 text-amber-900">{review.improve.map((s) => <li key={s}>{s}</li>)}</ul></div>}
        </div>
      )}
    </div>
  );
}
