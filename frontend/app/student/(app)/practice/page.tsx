"use client";
// Practice: make a quiz from any notes you choose: upload a file, pick one from your library
// (your files or your teachers' files), or paste notes.
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import Card from "@/components/Card";
import NotesInput from "@/components/NotesInput";
import { addNote, generateQuiz } from "@/lib/api";
import { save } from "@/lib/session";
import { Lang, LANGS } from "@/lib/types";

export default function Practice() {
  const router = useRouter();
  const [subject, setSubject] = useState("");
  const [notes, setNotes] = useState("");
  const [count, setCount] = useState(6);
  const [lang, setLang] = useState<Lang>("en");
  const [keep, setKeep] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => { setBusy(false); }, []);

  async function go() {
    setError("");
    if (!subject.trim()) return setError("Enter the subject or topic.");
    setBusy(true);
    try {
      const quiz = await generateQuiz(subject.trim(), notes, count, lang);
      if (keep && notes.trim().length >= 20) await addNote(subject.trim(), notes).catch(() => null);
      save("quiz", quiz);
      router.push("/student/quiz");
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Practice</h1>
        <p className="text-sm text-slate-500">Upload notes, pick any file from your library (yours or your teachers'), or paste notes. Questions come only from those notes, and your practice stays private.</p>
      </div>

      <Card>
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <label className="col-span-2 block text-sm font-medium">
              Subject / topic
              <input value={subject} onChange={(e) => setSubject(e.target.value)} placeholder="e.g. DBMS Transactions" className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
            </label>
            <label className="block text-sm font-medium">
              Questions
              <select value={count} onChange={(e) => setCount(Number(e.target.value))} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm">
                {[5, 6, 8, 10].map((n) => <option key={n} value={n}>{n}</option>)}
              </select>
            </label>
            <label className="block text-sm font-medium">
              Language
              <select value={lang} onChange={(e) => setLang(e.target.value as Lang)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm">
                {LANGS.map((l) => <option key={l.value} value={l.value}>{l.label}</option>)}
              </select>
            </label>
          </div>
          <NotesInput value={notes} onChange={setNotes} />
          <label className="flex items-center gap-2 text-sm text-slate-600">
            <input type="checkbox" checked={keep} onChange={(e) => setKeep(e.target.checked)} /> Save these notes for the Study Companion
          </label>
          {error && <p className="text-sm text-red-600">{error}</p>}
          <button onClick={go} disabled={busy} className="w-full rounded-lg bg-indigo-600 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-60">
            {busy ? "Building your quiz…" : "Generate quiz"}
          </button>
        </div>
      </Card>
    </div>
  );
}
