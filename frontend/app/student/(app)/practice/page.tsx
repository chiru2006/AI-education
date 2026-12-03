"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import Card from "@/components/Card";
import { generateQuiz } from "@/lib/api";
import { save } from "@/lib/session";

export default function Upload() {
  const router = useRouter();
  const [subject, setSubject] = useState("Database Management Systems");
  const [text, setText] = useState("");
  const [fileName, setFileName] = useState("");
  const [busy, setBusy] = useState(false);

  async function onFile(e: React.ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0];
    if (!f) return;
    setFileName(f.name);
    // Plain-text files are read here. PDFs are sent to the backend (PyMuPDF) once it is ready.
    if (f.type === "text/plain") setText(await f.text());
  }

  async function go() {
    setBusy(true);
    const quiz = await generateQuiz(subject, text);
    save("quiz", quiz);
    router.push("/student/quiz");
  }

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <h1 className="text-2xl font-bold">Practice from your notes</h1>
      <Card>
        <div className="space-y-4">
          <label className="block text-sm font-medium">
            Subject
            <input value={subject} onChange={(e) => setSubject(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
          </label>

          <label className="flex cursor-pointer flex-col items-center rounded-xl border-2 border-dashed border-slate-300 p-8 text-center text-sm text-slate-500 hover:border-indigo-400">
            <span className="font-medium text-slate-700">{fileName || "Click to upload notes (PDF or .txt)"}</span>
            <input type="file" accept=".pdf,.txt" onChange={onFile} className="hidden" />
          </label>

          <label className="block text-sm font-medium">
            …or paste your notes
            <textarea value={text} onChange={(e) => setText(e.target.value)} rows={5} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
          </label>

          <button onClick={go} disabled={busy} className="w-full rounded-lg bg-indigo-600 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-60">
            {busy ? "Generating quiz…" : "Generate quiz with AI"}
          </button>
        </div>
      </Card>
    </div>
  );
}
