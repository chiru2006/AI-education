"use client";
// Class notes: notes shared by teachers (and weekly-quiz notes). Read them, or make a private practice quiz.
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import Card from "@/components/Card";
import RichNotes from "@/components/RichNotes";
import { classNotes, classNotesQuiz } from "@/lib/api";
import { save } from "@/lib/session";
import { ClassNotes, Lang, LANGS } from "@/lib/types";

function when(iso: string | null) {
  if (!iso) return null;
  return new Date(iso).toLocaleString("en-IN", { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });
}

export default function ClassNotesPage() {
  const router = useRouter();
  const [notes, setNotes] = useState<ClassNotes[] | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [count, setCount] = useState(6);
  const [lang, setLang] = useState<Lang>("en");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    setBusy(null);
    classNotes().then((n) => { setNotes(n); if (n[0]) setOpen(`${n[0].notes_id}:1`); }).catch((e) => setError(e.message));
  }, []);

  async function practice(n: ClassNotes, week: number | null) {
    const key = `${n.notes_id}:${week ?? "all"}`;
    setBusy(key);
    setError("");
    try {
      save("quiz", await classNotesQuiz(n.notes_id, week, count, lang));
      router.push("/student/quiz");
    } catch (e) {
      setError((e as Error).message);
      setBusy(null);
    }
  }

  function makeCourse(n: ClassNotes) {
    save("course_prefill", { subject: n.title, text: n.parts.map((p) => p.text).join("\n\n") });
    router.push("/student/courses");
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Class notes</h1>
        <p className="text-sm text-slate-500">Notes your teachers uploaded for your class. Read them here, make your own AI practice quiz any time, turn them into a course, or use them for a viva practice.</p>
        <p className="mt-2 inline-block rounded-lg bg-indigo-50 px-3 py-1.5 text-xs text-indigo-800">🔒 Practice quizzes and courses you make here are private. Your teacher only sees the quizzes they set.</p>
      </div>

      <div className="flex flex-wrap items-end gap-3 text-sm">
        <label className="font-medium">Questions
          <select value={count} onChange={(e) => setCount(Number(e.target.value))} className="ml-2 rounded-lg border border-slate-300 px-2 py-1.5">{[5, 6, 8, 10].map((n) => <option key={n}>{n}</option>)}</select>
        </label>
        <label className="font-medium">Language
          <select value={lang} onChange={(e) => setLang(e.target.value as Lang)} className="ml-2 rounded-lg border border-slate-300 px-2 py-1.5">{LANGS.map((l) => <option key={l.value} value={l.value}>{l.label}</option>)}</select>
        </label>
      </div>
      {error && <p className="text-sm text-red-600">{error}</p>}

      {notes === null ? <p className="text-sm text-slate-400">Loading…</p> : notes.length === 0 ? (
        <Card><p className="text-sm text-slate-500">Your teachers have not shared notes with your class yet.</p></Card>
      ) : notes.map((n) => (
        <Card key={n.notes_id}>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-lg font-semibold">{n.title}</h2>
              <p className="text-xs text-slate-500">
                {n.kind === "notes" ? <>Subject notes from {n.teacher} · {n.weeks} part{n.weeks > 1 ? "s" : ""}</> : <>
                  From {n.teacher} · {n.released}/{n.weeks} weekly quizzes released
                  {n.next_quiz && <> · next quiz {when(n.next_quiz)}</>}</>}
              </p>
            </div>
            <div className="flex flex-wrap gap-2 text-xs">
              <button disabled={!!busy} onClick={() => practice(n, null)} className="rounded-lg bg-indigo-600 px-3 py-1.5 font-semibold text-white disabled:opacity-60">
                {busy === `${n.notes_id}:all` ? "Building…" : n.kind === "notes" ? "AI quiz on all parts" : "AI quiz on all weeks"}
              </button>
              <button onClick={() => makeCourse(n)} className="rounded-lg border border-slate-300 px-3 py-1.5">Make a 4-part course</button>
            </div>
          </div>
          <ul className="mt-4 space-y-2">
            {n.parts.map((p) => {
              const key = `${n.notes_id}:${p.week}`;
              const isOpen = open === key;
              return (
                <li key={p.week} className="rounded-xl border border-slate-200">
                  <button onClick={() => setOpen(isOpen ? null : key)} className="flex w-full items-center justify-between gap-2 px-4 py-2.5 text-left text-sm">
                    <span className="font-medium">{n.kind === "notes" ? "Part" : "Week"} {p.week}: {p.title}</span>
                    <span className="text-xs text-slate-400">{n.kind === "notes" ? "" : p.week <= n.released ? "Quiz released" : "Upcoming"} {isOpen ? "▲" : "▼"}</span>
                  </button>
                  {isOpen && (
                    <div className="border-t border-slate-100 px-4 py-3">
                      <div className="mb-2 flex flex-wrap gap-1.5">
                        {p.key_terms.map((t) => <span key={t} className="rounded-full bg-indigo-50 px-2 py-0.5 text-xs text-indigo-700">{t}</span>)}
                      </div>
                      <RichNotes text={p.text} className="max-h-96 overflow-y-auto rounded-lg bg-slate-50 p-3 text-sm leading-relaxed text-slate-800" />
                      <button disabled={!!busy} onClick={() => practice(n, p.week)} className="mt-3 rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white disabled:opacity-60">
                        {busy === key ? "Building your quiz…" : `AI practice quiz on ${n.kind === "notes" ? "Part" : "Week"} ${p.week}`}
                      </button>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </Card>
      ))}
    </div>
  );
}
