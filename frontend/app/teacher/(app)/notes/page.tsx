"use client";
// Subject notes: the teacher shares notes with a class; students read and study them in the app.
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import Card from "@/components/Card";
import NotesInput from "@/components/NotesInput";
import { addMaterial, deleteMaterial, getMaterial, myMaterials } from "@/lib/api";
import { save } from "@/lib/session";
import { Material } from "@/lib/types";

// Teachers share subject notes with a class. Students read them under "Class notes",
// make AI practice quizzes or a 4-part course from them, and use them for viva practice.
export default function SubjectNotes() {
  const router = useRouter();
  const [list, setList] = useState<Material[] | null>(null);
  const [title, setTitle] = useState("");
  const [cls, setCls] = useState("");
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [working, setWorking] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  function refresh() { myMaterials().then(setList).catch((e) => setMsg({ ok: false, text: e.message })); }
  useEffect(() => { setBusy(false); setWorking(null); refresh(); }, []);

  async function share() {
    setMsg(null);
    if (!title.trim() || !cls.trim()) return setMsg({ ok: false, text: "Enter the subject / chapter name and the class." });
    if (text.trim().length < 50) return setMsg({ ok: false, text: "Upload the notes (PDF or photo) or paste them." });
    setBusy(true);
    try {
      const r = await addMaterial(title.trim(), cls.trim(), text);
      setMsg({ ok: true, text: `Shared with class ${cls.trim()} (${r.students} student${r.students === 1 ? "" : "s"} signed up so far), split into ${r.parts} part${r.parts > 1 ? "s" : ""} for reading.` });
      setTitle(""); setText("");
      refresh();
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  }

  async function remove(m: Material) {
    if (!confirm(`Remove "${m.title}" from class ${m.class_name}? Students will no longer see it.`)) return;
    setWorking(m.material_id);
    await deleteMaterial(m.material_id).catch((e) => setMsg({ ok: false, text: e.message }));
    setWorking(null);
    refresh();
  }

  async function weekly(m: Material) {
    setWorking(m.material_id);
    try {
      const full = await getMaterial(m.material_id);
      save("weekly_prefill", { title: full.title, class_name: full.class_name, text: full.text });
      router.push("/teacher/weekly");
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
      setWorking(null);
    }
  }

  const field = "mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm";
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Subject notes</h1>
        <p className="text-sm text-slate-500">Upload your notes for a subject once. Every student in that class can read them in ClassMind (diagrams included), make AI practice quizzes, turn them into a study course, and practise a viva on them.</p>
      </div>

      <div className="grid gap-6 lg:grid-cols-5">
        <Card title="Share notes with a class" className="lg:col-span-3">
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-3">
              <label className="text-sm font-medium">Subject / chapter<input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Computer Networks – Module 1" className={field} /></label>
              <label className="text-sm font-medium">Class<input value={cls} onChange={(e) => setCls(e.target.value)} placeholder="e.g. 5th Sem A" className={field} /></label>
            </div>
            <NotesInput value={text} onChange={setText} label="Notes" />
            <button onClick={share} disabled={busy} className="w-full rounded-lg bg-emerald-600 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-60">
              {busy ? "Sharing…" : "Share with class"}
            </button>
          </div>
        </Card>
        <Card title="What students can do" className="lg:col-span-2">
          <ul className="list-disc space-y-2 pl-5 text-sm text-slate-700">
            <li>Read the notes part by part under <strong>Class notes</strong>, with diagrams.</li>
            <li>Make an <strong>AI practice quiz</strong> on any part, or on the whole subject.</li>
            <li>Turn them into a <strong>4-part study course</strong> with a final assessment.</li>
            <li>Practise a <strong>spoken viva</strong> on these notes.</li>
          </ul>
          <p className="mt-4 rounded-lg bg-slate-50 p-3 text-xs text-slate-600">🔒 Students&apos; practice quizzes, courses and viva scores are private to them. You see results only for tests and weekly quizzes you set.</p>
        </Card>
      </div>

      {msg && <p className={`text-sm ${msg.ok ? "text-emerald-700" : "text-red-600"}`}>{msg.text}</p>}

      <Card title="Notes you have shared">
        {list === null ? <p className="text-sm text-slate-400">Loading…</p> : list.length === 0 ? <p className="text-sm text-slate-500">Nothing shared yet.</p> : (
          <ul className="divide-y divide-slate-100">
            {list.map((m) => (
              <li key={m.material_id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <div className="min-w-0">
                  <p className="font-semibold">{m.title} · <span className="font-normal text-slate-500">{m.class_name}</span></p>
                  <p className="truncate text-xs text-slate-500">
                    {m.parts.length} part{m.parts.length > 1 ? "s" : ""} · {m.characters.toLocaleString()} characters{m.figures ? ` · ${m.figures} picture${m.figures > 1 ? "s" : ""}` : ""} · {new Date(m.created).toLocaleDateString("en-IN")}
                  </p>
                  <p className="truncate text-xs text-slate-400">{m.parts.join(" · ")}</p>
                </div>
                <div className="flex gap-2 text-xs">
                  <button disabled={working === m.material_id} onClick={() => weekly(m)} className="rounded-lg bg-slate-900 px-3 py-1.5 font-semibold text-white disabled:opacity-60">Make weekly AI quizzes</button>
                  <button disabled={working === m.material_id} onClick={() => remove(m)} className="rounded-lg px-3 py-1.5 text-slate-400 hover:text-red-600">Remove</button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
