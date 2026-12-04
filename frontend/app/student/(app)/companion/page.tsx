"use client";
// Study Companion: save notes, then ask questions answered only from those notes (with sources).
import { useEffect, useState } from "react";
import Card from "@/components/Card";
import RichNotes from "@/components/RichNotes";
import NotesInput from "@/components/NotesInput";
import { addNote, askCompanion, deleteNote, myNotes } from "@/lib/api";
import { CompanionAnswer, Lang, LANGS, Note } from "@/lib/types";

type Turn = { q: string; a: CompanionAnswer };

export default function Companion() {
  const [notes, setNotes] = useState<Note[] | null>(null);
  const [title, setTitle] = useState("");
  const [text, setText] = useState("");
  const [saving, setSaving] = useState(false);
  const [noteError, setNoteError] = useState("");
  const [question, setQuestion] = useState("");
  const [lang, setLang] = useState<Lang>("en");
  const [asking, setAsking] = useState(false);
  const [askError, setAskError] = useState("");
  const [turns, setTurns] = useState<Turn[]>([]);

  const load = () => myNotes().then(setNotes).catch((e) => setNoteError(e.message));
  useEffect(() => { load(); }, []);

  async function save() {
    setNoteError("");
    if (!title.trim()) return setNoteError("Give the notes a title.");
    if (text.trim().length < 20) return setNoteError("Upload or paste the notes first.");
    setSaving(true);
    try {
      await addNote(title.trim(), text);
      setTitle("");
      setText("");
      await load();
    } catch (e) {
      setNoteError((e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  async function ask(e: React.FormEvent) {
    e.preventDefault();
    setAskError("");
    if (question.trim().length < 3) return setAskError("Type a question.");
    setAsking(true);
    try {
      const a = await askCompanion(question.trim(), lang);
      setTurns([{ q: question.trim(), a }, ...turns]);
      setQuestion("");
    } catch (err) {
      setAskError((err as Error).message);
    } finally {
      setAsking(false);
    }
  }

  async function remove(id: string) {
    try { await deleteNote(id); await load(); } catch (e) { setNoteError((e as Error).message); }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Study Companion</h1>
        <p className="text-sm text-slate-500">Ask questions and get answers from your own saved notes.</p>
      </div>
      <div className="grid gap-6 lg:grid-cols-5">
        <div className="space-y-6 lg:col-span-3">
          <Card title="Ask about your notes">
            <form onSubmit={ask} className="space-y-3 text-sm">
              <textarea value={question} onChange={(e) => setQuestion(e.target.value)} rows={2} placeholder="e.g. What does the ROLLBACK command do?" className="w-full rounded-lg border border-slate-300 px-3 py-2" />
              <div className="flex flex-wrap gap-2">
                <select value={lang} onChange={(e) => setLang(e.target.value as Lang)} className="rounded-lg border border-slate-300 px-3 py-2" aria-label="Answer language">
                  {LANGS.map((l) => <option key={l.value} value={l.value}>{l.label}</option>)}
                </select>
                <button disabled={asking} className="flex-1 rounded-lg bg-indigo-600 px-4 py-2 font-semibold text-white disabled:opacity-60">{asking ? "Searching your notes…" : "Ask"}</button>
              </div>
              {askError && <p className="text-red-600">{askError}</p>}
            </form>
          </Card>
          {turns.map((t, i) => (
            <Card key={i}>
              <p className="text-sm font-semibold">Q: {t.q}</p>
              {t.a.mode === "ai" && t.a.answer && <p className="mt-2 whitespace-pre-line text-sm text-slate-800">{t.a.answer}</p>}
              {t.a.mode === "none" && <p className="mt-2 text-sm text-slate-600">{t.a.answer}</p>}
              {t.a.sources.length > 0 && (
                <div className="mt-3 space-y-2">
                  <p className="text-xs font-semibold uppercase text-slate-500">{t.a.mode === "ai" ? "From your notes" : "Most relevant parts of your notes"}</p>
                  {t.a.sources.map((s, k) => (
                    <blockquote key={k} className="rounded-md border-l-0 bg-slate-50 p-3 text-sm text-slate-700">
                      <span className="mb-1 block text-xs text-slate-500">[{k + 1}] {s.source} · {s.heading}</span>
                      <RichNotes text={s.text} />
                    </blockquote>
                  ))}
                </div>
              )}
            </Card>
          ))}
        </div>

        <div className="space-y-6 lg:col-span-2">
          <Card title="Add notes">
            <div className="space-y-3 text-sm">
              <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Title (e.g. DBMS Unit 2)" className="w-full rounded-lg border border-slate-300 px-3 py-2" />
              <NotesInput value={text} onChange={setText} />
              {noteError && <p className="text-red-600">{noteError}</p>}
              <button onClick={save} disabled={saving} className="w-full rounded-lg bg-slate-900 py-2 font-semibold text-white disabled:opacity-60">{saving ? "Saving…" : "Save to my notes"}</button>
            </div>
          </Card>
          <Card title="My notes">
            {notes === null ? <p className="text-sm text-slate-400">Loading…</p> : notes.length === 0 ? (
              <p className="text-sm text-slate-500">No notes saved yet.</p>
            ) : (
              <ul className="divide-y divide-slate-100 text-sm">
                {notes.map((n) => (
                  <li key={n.note_id} className="flex items-center justify-between py-2">
                    <span><span className="font-medium">{n.title}</span> <span className="text-slate-500">· {n.characters.toLocaleString()} chars</span></span>
                    <button onClick={() => remove(n.note_id)} className="text-xs text-red-600">Delete</button>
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
