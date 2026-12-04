"use client";
// Practice & Companion in one place: choose your notes once (upload, pick from your library or paste),
// then either get a quiz on them or ask questions that are answered only from your saved notes.
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import Card from "@/components/Card";
import NotesInput from "@/components/NotesInput";
import RichNotes from "@/components/RichNotes";
import { addNote, askCompanion, deleteNote, generateQuiz, getMyNote, myNotes } from "@/lib/api";
import { save } from "@/lib/session";
import { CompanionAnswer, Lang, LANGS, Note } from "@/lib/types";

type Turn = { q: string; a: CompanionAnswer };

export default function Practice() {
  const router = useRouter();
  const [tab, setTab] = useState<"quiz" | "ask">("quiz");
  // the notes, shared by both tabs
  const [subject, setSubject] = useState("");
  const [notes, setNotes] = useState("");
  const [savedText, setSavedText] = useState("");          // what was last saved, so it is not saved twice
  const [lang, setLang] = useState<Lang>("en");
  const [saved, setSaved] = useState<Note[] | null>(null);
  const [error, setError] = useState("");
  // quiz
  const [count, setCount] = useState(6);
  const [keep, setKeep] = useState(true);
  const [busy, setBusy] = useState(false);
  // ask
  const [question, setQuestion] = useState("");
  const [asking, setAsking] = useState(false);
  const [turns, setTurns] = useState<Turn[]>([]);

  const loadSaved = () => myNotes().then(setSaved).catch(() => setSaved([]));
  useEffect(() => { myNotes().then(setSaved).catch(() => setSaved([])); }, []);

  // keep the notes in "My saved notes" (the companion answers from these)
  async function saveNotes() {
    if (notes.trim().length < 20 || notes === savedText) return;
    await addNote(subject.trim() || "My notes", notes);
    setSavedText(notes);
    loadSaved();
  }

  async function makeQuiz() {
    setError("");
    if (!subject.trim()) return setError("Enter the subject or topic.");
    if (notes.trim().length < 20) return setError("Upload, pick or paste your notes first.");
    setBusy(true);
    try {
      const quiz = await generateQuiz(subject.trim(), notes, count, lang);
      if (keep) await saveNotes().catch(() => null);
      save("quiz", quiz);
      router.push("/student/quiz");
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }

  async function ask(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    if (question.trim().length < 3) return setError("Type a question.");
    if ((saved?.length ?? 0) === 0 && notes.trim().length < 20) return setError("Add your notes above first, so there is something to answer from.");
    setAsking(true);
    try {
      await saveNotes();                                   // notes in the box are included in the answer
      const a = await askCompanion(question.trim(), lang);
      setTurns([{ q: question.trim(), a }, ...turns]);
      setQuestion("");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setAsking(false);
    }
  }

  async function loadNote(id: string) {
    setError("");
    try {
      const n = await getMyNote(id);
      setSubject(n.title); setNotes(n.text); setSavedText(n.text);
    } catch (e) { setError((e as Error).message); }
  }

  async function remove(id: string) {
    if (!confirm("Delete these saved notes?")) return;
    try { await deleteNote(id); loadSaved(); } catch (e) { setError((e as Error).message); }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Practice & Companion</h1>
        <p className="text-sm text-slate-500">Choose your notes once, then take a quiz on them or ask questions about them. Everything comes only from your notes and stays private.</p>
      </div>

      <div className="grid gap-6 lg:grid-cols-5">
        <div className="space-y-6 lg:col-span-3">
          <Card title="1. Your notes">
            <div className="space-y-3 text-sm">
              <div className="grid grid-cols-3 gap-3">
                <label className="col-span-2 block font-medium">Subject / topic
                  <input value={subject} onChange={(e) => setSubject(e.target.value)} placeholder="e.g. DBMS Transactions" className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2" />
                </label>
                <label className="block font-medium">Language
                  <select value={lang} onChange={(e) => setLang(e.target.value as Lang)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2">
                    {LANGS.map((l) => <option key={l.value} value={l.value}>{l.label}</option>)}
                  </select>
                </label>
              </div>
              <NotesInput value={notes} onChange={setNotes} />
            </div>
          </Card>

          <Card>
            <div className="mb-4 grid grid-cols-2 gap-2 rounded-xl bg-slate-100 p-1 text-sm font-semibold">
              <button onClick={() => { setTab("quiz"); setError(""); }} className={`rounded-lg py-2 ${tab === "quiz" ? "bg-white shadow-sm" : "text-slate-500"}`}>📝 Quiz me</button>
              <button onClick={() => { setTab("ask"); setError(""); }} className={`rounded-lg py-2 ${tab === "ask" ? "bg-white shadow-sm" : "text-slate-500"}`}>💬 Ask my notes</button>
            </div>

            {tab === "quiz" ? (
              <div className="space-y-3 text-sm">
                <div className="flex flex-wrap items-end gap-3">
                  <label className="block font-medium">Questions
                    <select value={count} onChange={(e) => setCount(Number(e.target.value))} className="mt-1 block rounded-lg border border-slate-300 px-3 py-2">
                      {[5, 6, 8, 10].map((n) => <option key={n} value={n}>{n}</option>)}
                    </select>
                  </label>
                  <label className="flex items-center gap-2 pb-2 text-slate-600">
                    <input type="checkbox" checked={keep} onChange={(e) => setKeep(e.target.checked)} /> Save these notes so I can ask about them later
                  </label>
                </div>
                {error && <p className="text-red-600">{error}</p>}
                <button onClick={makeQuiz} disabled={busy} className="w-full rounded-lg bg-indigo-600 py-2 font-semibold text-white hover:bg-indigo-700 disabled:opacity-60">
                  {busy ? "Building your quiz…" : "Generate quiz"}
                </button>
              </div>
            ) : (
              <form onSubmit={ask} className="space-y-3 text-sm">
                <textarea value={question} onChange={(e) => setQuestion(e.target.value)} rows={2} placeholder="e.g. What does the ROLLBACK command do?" className="w-full rounded-lg border border-slate-300 px-3 py-2" />
                <p className="text-xs text-slate-500">Answers come from the notes above and all your saved notes. The notes above are saved automatically when you ask.</p>
                {error && <p className="text-red-600">{error}</p>}
                <button disabled={asking} className="w-full rounded-lg bg-indigo-600 py-2 font-semibold text-white hover:bg-indigo-700 disabled:opacity-60">{asking ? "Searching your notes…" : "Ask"}</button>
              </form>
            )}
          </Card>

          {tab === "ask" && turns.map((t, i) => (
            <Card key={i}>
              <p className="text-sm font-semibold">Q: {t.q}</p>
              {t.a.mode === "ai" && t.a.answer && <p className="mt-2 whitespace-pre-line text-sm text-slate-800">{t.a.answer}</p>}
              {t.a.mode === "none" && <p className="mt-2 text-sm text-slate-600">{t.a.answer}</p>}
              {t.a.sources.length > 0 && (
                <div className="mt-3 space-y-2">
                  <p className="text-xs font-semibold uppercase text-slate-500">{t.a.mode === "ai" ? "From your notes" : "Most relevant parts of your notes"}</p>
                  {t.a.sources.map((s, k) => (
                    <blockquote key={k} className="rounded-md bg-slate-50 p-3 text-sm text-slate-700">
                      <span className="mb-1 block text-xs text-slate-500">[{k + 1}] {s.source} · {s.heading}</span>
                      <RichNotes text={s.text} />
                    </blockquote>
                  ))}
                </div>
              )}
            </Card>
          ))}
        </div>

        <div className="lg:col-span-2">
          <Card title="My saved notes">
            {saved === null ? <p className="text-sm text-slate-400">Loading…</p> : saved.length === 0 ? (
              <p className="text-sm text-slate-500">Nothing saved yet. Notes you quiz on or ask about are kept here.</p>
            ) : (
              <ul className="divide-y divide-slate-100 text-sm">
                {saved.map((n) => (
                  <li key={n.note_id} className="flex items-center justify-between gap-2 py-2">
                    <span className="min-w-0"><span className="font-medium">{n.title}</span> <span className="text-slate-500">· {n.characters.toLocaleString()} chars</span></span>
                    <span className="flex shrink-0 gap-3 text-xs font-medium">
                      <button onClick={() => loadNote(n.note_id)} className="text-indigo-600">Use</button>
                      <button onClick={() => remove(n.note_id)} className="text-red-600">Delete</button>
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      </div>
    </div>
  );
}
