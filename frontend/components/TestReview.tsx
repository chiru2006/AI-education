"use client";
// After a test: every question with the student's answer, the right answer and the picture if any.
import QuizImage from "@/components/QuizImage";
import { useEffect, useState } from "react";
import { deleteTest, publishTest, saveQuestions, teacherTest } from "@/lib/api";
import { EditableQuestion, TeacherTest } from "@/lib/types";

// Teacher reviews / edits AI-or-notes generated questions, then publishes (students get notified).
export default function TestReview({ tid, onDone }: { tid: string; onDone: (msg: string) => void }) {
  const [test, setTest] = useState<TeacherTest | null>(null);
  const [qs, setQs] = useState<EditableQuestion[]>([]);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    teacherTest(tid).then((t) => { setTest(t); setQs(t.questions); }).catch((e) => setError(e.message));
  }, [tid]);

  const draft = test?.status === "draft";
  const set = (i: number, patch: Partial<EditableQuestion>) => setQs(qs.map((q, j) => (j === i ? { ...q, ...patch } : q)));

  async function run(kind: "save" | "publish" | "delete") {
    setError("");
    if (kind === "delete" && !window.confirm("Delete this test and its results?")) return;
    setBusy(kind);
    try {
      if (kind === "delete") {
        await deleteTest(tid);
        return onDone("Test deleted.");
      }
      if (draft) await saveQuestions(tid, qs);
      if (kind === "save") {
        setBusy("");
        return onDone("Questions saved. The test is still a draft.");
      }
      const r = await publishTest(tid);
      let m = `Published to ${test?.class_name} (${r.students} student${r.students === 1 ? "" : "s"}).`;
      if (r.students && r.emailed) m += " Students were emailed.";
      else if (r.students && !r.automation_configured) m += " Email not sent: N8N_WEBHOOK_URL is not set.";
      else if (r.students) m += " Email could not be sent: check n8n.";
      onDone(m);
    } catch (e) {
      setError((e as Error).message);
      setBusy("");
    }
  }

  if (!test) return <p className="text-sm text-slate-400">{error || "Loading questions…"}</p>;
  const field = "w-full rounded-md border border-slate-300 px-2 py-1.5 text-sm";
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="font-semibold">{test.title} · {test.class_name}</p>
          <p className="text-xs text-slate-500">
            {draft ? "Draft: students cannot see it yet. Check and edit the questions, then publish." : "Published: questions are locked."}{" "}
            Source: {test.source === "ai" ? "AI" : "your notes"}
          </p>
        </div>
        <span className={`rounded px-2 py-0.5 text-xs font-semibold ${draft ? "bg-amber-50 text-amber-700" : "bg-emerald-50 text-emerald-700"}`}>{draft ? "Draft" : "Published"}</span>
      </div>

      <ol className="space-y-3">
        {qs.map((q, i) => (
          <li key={q.id} className="rounded-lg border border-slate-200 p-3">
            <div className="mb-2 flex gap-2">
              <span className="pt-1.5 text-sm font-semibold">{i + 1}.</span>
              <QuizImage id={q.image} small />
              <textarea disabled={!draft} value={q.text} onChange={(e) => set(i, { text: e.target.value })} rows={2} className={field} />
            </div>
            <div className="grid gap-2 sm:grid-cols-2">
              {q.options.map((o, k) => (
                <label key={k} className={`flex items-center gap-2 rounded-md border px-2 py-1 ${q.answer_index === k ? "border-emerald-500 bg-emerald-50" : "border-slate-200"}`}>
                  <input type="radio" disabled={!draft} checked={q.answer_index === k} onChange={() => set(i, { answer_index: k })} aria-label={`Correct answer ${k + 1}`} />
                  <input disabled={!draft} value={o} onChange={(e) => set(i, { options: q.options.map((x, m) => (m === k ? e.target.value : x)) })} className="w-full bg-transparent text-sm outline-none" />
                </label>
              ))}
            </div>
            <input disabled={!draft} value={q.topic} onChange={(e) => set(i, { topic: e.target.value })} className="mt-2 w-40 rounded-md border border-slate-200 px-2 py-1 text-xs" aria-label="Topic" />
            {q.evidence && <p className="mt-2 border-l-2 border-slate-300 pl-2 text-xs italic text-slate-500">Proof from the notes: “{q.evidence}”</p>}
          </li>
        ))}
      </ol>

      {error && <p className="text-sm text-red-600">{error}</p>}
      <div className="flex flex-wrap gap-2">
        {draft && <button onClick={() => run("publish")} disabled={!!busy} className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-60">{busy === "publish" ? "Publishing…" : "Publish & notify students"}</button>}
        {draft && <button onClick={() => run("save")} disabled={!!busy} className="rounded-lg border border-slate-300 px-4 py-2 text-sm disabled:opacity-60">{busy === "save" ? "Saving…" : "Save draft"}</button>}
        <button onClick={() => run("delete")} disabled={!!busy} className="rounded-lg border border-red-200 px-4 py-2 text-sm text-red-600 disabled:opacity-60">{busy === "delete" ? "Deleting…" : "Delete test"}</button>
        <button onClick={() => onDone("")} className="rounded-lg px-4 py-2 text-sm text-slate-500">Close</button>
      </div>
    </div>
  );
}
