"use client";
// Courses: upload a subject PDF to make a 5-part course; list of the student's courses.
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import Card from "@/components/Card";
import NotesInput from "@/components/NotesInput";
import { createCourse, deleteCourse, myCourses } from "@/lib/api";
import { load, save } from "@/lib/session";
import { CourseSummary, Lang, LANGS } from "@/lib/types";

export default function Courses() {
  const router = useRouter();
  const [courses, setCourses] = useState<CourseSummary[] | null>(null);
  const [subject, setSubject] = useState("");
  const [text, setText] = useState("");
  const [lang, setLang] = useState<Lang>("en");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const pre = load<{ subject: string; text: string }>("course_prefill");
    if (pre) { setSubject(pre.subject); setText(pre.text); save("course_prefill", null); }
  }, []);
  useEffect(() => { setBusy(false); myCourses().then(setCourses).catch((e) => setError(e.message)); }, []);

  async function create() {
    setError("");
    if (!subject.trim()) return setError("Enter the subject name.");
    if (text.trim().length < 200) return setError("Upload the subject PDF (or paste at least a page of notes).");
    setBusy(true);
    try {
      const c = await createCourse(subject.trim(), text, lang);
      router.push(`/student/courses/view?id=${c.course_id}`);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }

  async function remove(id: string) {
    if (!confirm("Delete this course and its scores?")) return;
    await deleteCourse(id).catch((e) => setError(e.message));
    setCourses((cs) => cs?.filter((c) => c.course_id !== id) ?? null);
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Subject courses</h1>
        <p className="text-sm text-slate-500">Upload a subject PDF. ClassMind splits it into 4 parts to study one by one, then Part 5 is a final assessment and you get your overall performance for the subject.</p>
      </div>

      <div className="grid gap-6 lg:grid-cols-5">
        <Card title="Create a course from a PDF" className="lg:col-span-3">
          <div className="space-y-4">
            <div className="grid grid-cols-3 gap-3">
              <label className="col-span-2 block text-sm font-medium">
                Subject
                <input value={subject} onChange={(e) => setSubject(e.target.value)} placeholder="e.g. DBMS" className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
              </label>
              <label className="block text-sm font-medium">
                Language
                <select value={lang} onChange={(e) => setLang(e.target.value as Lang)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm">
                  {LANGS.map((l) => <option key={l.value} value={l.value}>{l.label}</option>)}
                </select>
              </label>
            </div>
            <NotesInput value={text} onChange={setText} label="Subject content" />
            {error && <p className="text-sm text-red-600">{error}</p>}
            <button onClick={create} disabled={busy} className="w-full rounded-lg bg-indigo-600 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-60">
              {busy ? "Splitting into 4 parts and building questions…" : "Create course"}
            </button>
          </div>
        </Card>

        <Card title="How it works" className="lg:col-span-2">
          <ol className="space-y-2 text-sm text-slate-700">
            {["Part 1", "Part 2", "Part 3", "Part 4"].map((p) => (
              <li key={p} className="flex gap-2"><span className="w-14 shrink-0 font-semibold text-indigo-600">{p}</span>Read the notes, then a 3-question check unlocks the next part.</li>
            ))}
            <li className="flex gap-2"><span className="w-14 shrink-0 font-semibold text-emerald-600">Part 5</span>Final assessment with questions from all 4 parts.</li>
            <li className="flex gap-2"><span className="w-14 shrink-0 font-semibold text-slate-900">Report</span>Overall %, grade, score per part, strongest and weakest part, what to revise.</li>
          </ol>
        </Card>
      </div>

      <Card title="My courses">
        {courses === null ? <p className="text-sm text-slate-400">Loading…</p> : courses.length === 0 ? (
          <p className="text-sm text-slate-500">No courses yet. Upload a subject PDF above.</p>
        ) : (
          <ul className="divide-y divide-slate-100">
            {courses.map((c) => (
              <li key={c.course_id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <div className="min-w-0">
                  <p className="font-semibold">{c.subject}</p>
                  <p className="truncate text-xs text-slate-500">{c.parts.join(" · ")}</p>
                  <div className="mt-2 flex gap-1">
                    {[0, 1, 2, 3, 4].map((i) => <span key={i} className={`h-1.5 w-8 rounded-full ${i < c.progress ? "bg-indigo-600" : "bg-slate-200"}`} />)}
                  </div>
                </div>
                <div className="flex items-center gap-3 text-sm">
                  {c.final_percent !== null && <span className="rounded bg-emerald-50 px-2 py-1 text-xs font-semibold text-emerald-700">Final {c.final_percent}%</span>}
                  <span className="text-xs text-slate-500">{c.progress}/5 done</span>
                  <Link href={`/student/courses/view?id=${c.course_id}`} className="rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white">
                    {c.progress === 5 ? "View report" : c.progress === 0 ? "Start" : "Continue"}
                  </Link>
                  <button onClick={() => remove(c.course_id)} className="text-xs text-slate-400 hover:text-red-600">Delete</button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
