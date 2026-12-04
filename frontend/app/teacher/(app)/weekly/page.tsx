"use client";
// Weekly AI quizzes: upload notes once, and one quiz is released to the class every week.
import { useEffect, useState } from "react";
import Card from "@/components/Card";
import NotesInput from "@/components/NotesInput";
import { createSchedule, deleteSchedule, mySchedules, runScheduleNow, toggleSchedule } from "@/lib/api";
import { Lang, LANGS, Schedule } from "@/lib/types";
import { load, save } from "@/lib/session";

const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

function when(iso: string | null) {
  if (!iso) return "—";
  return new Date(iso).toLocaleString("en-IN", { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });
}

export default function WeeklyQuizzes() {
  const [list, setList] = useState<Schedule[] | null>(null);
  const [title, setTitle] = useState("");
  const [cls, setCls] = useState("");
  const [notes, setNotes] = useState("");
  const [weeks, setWeeks] = useState(4);
  const [day, setDay] = useState(0);
  const [time, setTime] = useState("09:00");
  const [count, setCount] = useState(6);
  const [lang, setLang] = useState<Lang>("en");
  const [startNow, setStartNow] = useState(true);
  const [busy, setBusy] = useState(false);
  const [working, setWorking] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  function refresh() { mySchedules().then(setList).catch((e) => setMsg({ ok: false, text: e.message })); }
  useEffect(() => {
    setBusy(false); setWorking(null); refresh();
    const pre = load<{ title: string; class_name: string; text: string }>("weekly_prefill");
    if (pre) { setTitle(pre.title); setCls(pre.class_name); setNotes(pre.text); save("weekly_prefill", null); }
  }, []);

  async function create() {
    setMsg(null);
    if (!title.trim() || !cls.trim()) return setMsg({ ok: false, text: "Enter the subject and the class." });
    if (notes.trim().length < 200) return setMsg({ ok: false, text: "Upload the subject notes (PDF) or paste at least a page of notes." });
    setBusy(true);
    try {
      const r = await createSchedule({ title: title.trim(), class_name: cls.trim(), material_text: notes, weeks, weekday: day, time, num_questions: count, lang, start_now: startNow });
      const first = r.first_release ? ` Week 1 is already published to ${r.first_release.students} student(s)${r.first_release.emailed ? " and emailed" : ""}.` : "";
      setMsg({ ok: true, text: `Scheduled: a new AI quiz every ${r.day} at ${r.time} for ${r.weeks} weeks.${first}` });
      setTitle(""); setNotes("");
      refresh();
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  }

  async function act(id: string, fn: () => Promise<unknown>, done: string) {
    setWorking(id);
    setMsg(null);
    try { await fn(); setMsg({ ok: true, text: done }); refresh(); }
    catch (e) { setMsg({ ok: false, text: (e as Error).message }); }
    finally { setWorking(null); }
  }

  const field = "mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm";
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Weekly AI quizzes</h1>
        <p className="text-sm text-slate-500">Upload a subject&apos;s notes once. Every week ClassMind takes the next part of the notes, makes a new AI quiz, publishes it to your class and emails the students. Results appear on your dashboard like any test you set.</p>
      </div>

      <div className="grid gap-6 lg:grid-cols-5">
        <Card title="New weekly schedule" className="lg:col-span-3">
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-3">
              <label className="text-sm font-medium">Subject<input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. DBMS" className={field} /></label>
              <label className="text-sm font-medium">Class<input value={cls} onChange={(e) => setCls(e.target.value)} placeholder="e.g. 5th Sem A" className={field} /></label>
            </div>
            <NotesInput value={notes} onChange={setNotes} label="Subject notes" />
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
              <label className="text-sm font-medium">Weeks
                <select value={weeks} onChange={(e) => setWeeks(Number(e.target.value))} className={field}>{[2, 3, 4, 5, 6, 8, 10, 12].map((n) => <option key={n}>{n}</option>)}</select>
              </label>
              <label className="text-sm font-medium">Every
                <select value={day} onChange={(e) => setDay(Number(e.target.value))} className={field}>{DAYS.map((d, i) => <option key={d} value={i}>{d}</option>)}</select>
              </label>
              <label className="text-sm font-medium">At (IST)<input type="time" value={time} onChange={(e) => setTime(e.target.value)} className={field} /></label>
              <label className="text-sm font-medium">Questions
                <select value={count} onChange={(e) => setCount(Number(e.target.value))} className={field}>{[5, 6, 8, 10].map((n) => <option key={n}>{n}</option>)}</select>
              </label>
              <label className="text-sm font-medium">Language
                <select value={lang} onChange={(e) => setLang(e.target.value as Lang)} className={field}>{LANGS.map((l) => <option key={l.value} value={l.value}>{l.label}</option>)}</select>
              </label>
            </div>
            <label className="flex items-center gap-2 text-sm text-slate-600">
              <input type="checkbox" checked={startNow} onChange={(e) => setStartNow(e.target.checked)} /> Publish Week 1 now (otherwise it starts on the next {DAYS[day]})
            </label>
            <button onClick={create} disabled={busy} className="w-full rounded-lg bg-emerald-600 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-60">
              {busy ? "Splitting notes into weeks and building quizzes…" : "Create weekly schedule"}
            </button>
          </div>
        </Card>

        <Card title="How it works" className="lg:col-span-2">
          <ol className="list-decimal space-y-2 pl-5 text-sm text-slate-700">
            <li>Your notes are split into one part per week.</li>
            <li>On the chosen day and time, AI writes a quiz from that week&apos;s part.</li>
            <li>The quiz is published to the class and every student gets an email.</li>
            <li>Students also see your notes under <strong>Class notes</strong> and can make their own AI practice quizzes or a 4-part course from them.</li>
          </ol>
          <p className="mt-4 rounded-lg bg-slate-50 p-3 text-xs text-slate-600">🔒 Privacy: you only see results of quizzes you set (assigned tests and these weekly quizzes). Students&apos; own practice quizzes, courses and reports stay private to them.</p>
        </Card>
      </div>

      {msg && <p className={`text-sm ${msg.ok ? "text-emerald-700" : "text-red-600"}`}>{msg.text}</p>}

      <Card title="My weekly schedules">
        {list === null ? <p className="text-sm text-slate-400">Loading…</p> : list.length === 0 ? <p className="text-sm text-slate-500">No schedules yet.</p> : (
          <ul className="space-y-4">
            {list.map((s) => (
              <li key={s.schedule_id} className="rounded-xl border border-slate-200 p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <p className="font-semibold">{s.title} · <span className="font-normal text-slate-500">{s.class_name}</span></p>
                    <p className="text-xs text-slate-500">Every {s.day} at {s.time} IST · {s.num_questions} questions · {s.released}/{s.weeks} weeks released</p>
                    <p className="mt-1 text-xs">
                      <span className={`rounded px-2 py-0.5 font-semibold ${s.status === "active" ? "bg-emerald-50 text-emerald-700" : s.status === "paused" ? "bg-amber-50 text-amber-700" : "bg-slate-100 text-slate-600"}`}>
                        {s.status === "active" ? "Active" : s.status === "paused" ? "Paused" : "Finished"}
                      </span>
                      {s.status === "active" && <span className="ml-2 text-slate-500">Next quiz: {when(s.next_run)}</span>}
                    </p>
                    {s.last_error && <p className="mt-1 text-xs text-red-600">{s.last_error}</p>}
                  </div>
                  <div className="flex flex-wrap gap-2 text-xs">
                    {s.status !== "done" && (
                      <button disabled={working === s.schedule_id} onClick={() => act(s.schedule_id, () => runScheduleNow(s.schedule_id), `Week ${s.released + 1} of ${s.title} published.`)}
                        className="rounded-lg bg-slate-900 px-3 py-1.5 font-semibold text-white disabled:opacity-60">
                        {working === s.schedule_id ? "Working…" : `Release week ${s.released + 1} now`}
                      </button>
                    )}
                    {s.status !== "done" && (
                      <button onClick={() => act(s.schedule_id, () => toggleSchedule(s.schedule_id), s.status === "active" ? "Schedule paused." : "Schedule resumed.")} className="rounded-lg border border-slate-300 px-3 py-1.5">
                        {s.status === "active" ? "Pause" : "Resume"}
                      </button>
                    )}
                    <button onClick={() => { if (confirm("Delete this schedule? Quizzes already published stay.")) act(s.schedule_id, () => deleteSchedule(s.schedule_id), "Schedule deleted."); }}
                      className="rounded-lg px-3 py-1.5 text-slate-400 hover:text-red-600">Delete</button>
                  </div>
                </div>
                <ol className="mt-3 grid gap-1.5 text-xs sm:grid-cols-2">
                  {s.parts.map((p) => {
                    const done = s.tests.find((t) => t.week === p.week);
                    return (
                      <li key={p.week} className={`flex items-center justify-between gap-2 rounded-lg border px-3 py-1.5 ${done ? "border-emerald-200 bg-emerald-50" : "border-slate-200"}`}>
                        <span className="truncate">Week {p.week}: {p.title}</span>
                        <span className={done ? "text-emerald-700" : "text-slate-400"}>{done ? "Published" : "Scheduled"}</span>
                      </li>
                    );
                  })}
                </ol>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
