"use client";
// Teacher dashboard: create a test (draft -> review -> publish), see results and send weak-topic reminders.
import { useEffect, useState } from "react";
import Card from "@/components/Card";
import NotesInput from "@/components/NotesInput";
import TestReview from "@/components/TestReview";
import TopicChart from "@/components/TopicChart";
import { assignTest, sendReminders, teacherSummary } from "@/lib/api";
import { currentUser } from "@/lib/auth";
import { Lang, LANGS, TeacherSummary } from "@/lib/types";

function today() {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}

export default function Teacher() {
  const user = currentUser();
  const [title, setTitle] = useState("");
  const [cls, setCls] = useState("");
  const [due, setDue] = useState("");
  const [notes, setNotes] = useState("");
  const [count, setCount] = useState(6);
  const [lang, setLang] = useState<Lang>("en");
  const [reviewing, setReviewing] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [ok, setOk] = useState("");
  const [error, setError] = useState("");
  const [sum, setSum] = useState<TeacherSummary | null>(null);
  const [loadError, setLoadError] = useState("");
  const [remCls, setRemCls] = useState("");
  const [remBusy, setRemBusy] = useState(false);
  const [remMsg, setRemMsg] = useState<{ ok: boolean; text: string } | null>(null);

  async function remind() {
    const c = remCls || sum?.tests[0]?.class_name || "";
    if (!c) return setRemMsg({ ok: false, text: "Assign a test to a class first." });
    setRemBusy(true);
    setRemMsg(null);
    try {
      const r = await sendReminders(c);
      if (r.reminded === 0) setRemMsg({ ok: true, text: r.message || "No student has weak topics yet." });
      else if (r.emailed) setRemMsg({ ok: true, text: `Revision plans emailed to ${r.reminded} of ${r.students} students in ${c}.` });
      else if (!r.automation_configured) setRemMsg({ ok: false, text: "Not sent: N8N_REMINDER_URL is not set on the server." });
      else setRemMsg({ ok: false, text: "Not sent: check the n8n revision-reminder workflow." });
    } catch (e) {
      setRemMsg({ ok: false, text: (e as Error).message });
    } finally {
      setRemBusy(false);
    }
  }

  function refresh() {
    teacherSummary().then((s) => { setSum(s); setLoadError(""); }).catch((e) => setLoadError(e.message));
  }
  useEffect(() => {
    refresh();
    const t = setInterval(refresh, 10000); // results update while students submit
    return () => clearInterval(t);
  }, []);

  async function assign(e: React.FormEvent) {
    e.preventDefault();
    setOk("");
    setError("");
    if (!title.trim()) return setError("Enter the test topic.");
    if (!cls.trim()) return setError("Enter the class.");
    if (due && due < today()) return setError("Due date cannot be in the past.");
    setBusy(true);
    try {
      const r = await assignTest({ title: title.trim(), class_name: cls.trim(), due_date: due, material_text: notes, num_questions: count, lang });
      setOk("Questions generated as a draft. Review them below, then publish.");
      setTitle("");
      setNotes("");
      setReviewing(r.test_id);
      refresh();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const weak = sum?.topics.filter((t) => t.accuracy < 60).length ?? 0;
  const field = "w-full rounded-lg border border-slate-300 px-3 py-2";

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Teacher dashboard</h1>
        <p className="text-sm text-slate-500">{user?.name}</p>
      </div>
      {loadError && <p className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{loadError}</p>}

      <div className="grid gap-6 md:grid-cols-2">
        <Card title="Assign a test">
          <form onSubmit={assign} className="space-y-3 text-sm">
            <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Test topic (e.g. DBMS Unit 2)" className={field} />
            <div className="grid grid-cols-3 gap-3">
              <input value={cls} onChange={(e) => setCls(e.target.value)} placeholder="Class (e.g. 5th Sem A)" className={`${field} col-span-2`} />
              <select value={count} onChange={(e) => setCount(Number(e.target.value))} className={field} aria-label="Number of questions">
                {[5, 6, 8, 10].map((n) => <option key={n} value={n}>{n} Qs</option>)}
              </select>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <label className="block text-xs text-slate-500">
                Due date (optional)
                <input type="date" min={today()} value={due} onChange={(e) => setDue(e.target.value)} className={`${field} mt-1`} />
              </label>
              <label className="block text-xs text-slate-500">
                Language
                <select value={lang} onChange={(e) => setLang(e.target.value as Lang)} className={`${field} mt-1`}>
                  {LANGS.map((l) => <option key={l.value} value={l.value}>{l.label}</option>)}
                </select>
              </label>
            </div>
            <NotesInput value={notes} onChange={setNotes} label="Notes for this test (recommended)" />
            <button disabled={busy} className="w-full rounded-lg bg-emerald-600 py-2 font-semibold text-white hover:bg-emerald-700 disabled:opacity-60">
              {busy ? "Generating questions…" : "Generate questions"}
            </button>
            {error && <p className="text-red-600">{error}</p>}
            {ok && <p className="text-emerald-700">✓ {ok}</p>}
          </form>
        </Card>

        <div className="space-y-6">
          <Card title="Class summary">
            <div className="grid grid-cols-3 gap-3 text-center">
              <div><p className="text-3xl font-bold">{sum?.submissions ?? 0}</p><p className="text-xs text-slate-500">Submissions</p></div>
              <div><p className="text-3xl font-bold text-indigo-600">{sum?.average ?? 0}%</p><p className="text-xs text-slate-500">Class average</p></div>
              <div><p className="text-3xl font-bold text-red-500">{weak}</p><p className="text-xs text-slate-500">Weak topics</p></div>
            </div>
          </Card>
          <Card title="My tests">
            {!sum || sum.tests.length === 0 ? <p className="text-sm text-slate-500">No tests assigned yet.</p> : (
              <ul className="divide-y divide-slate-100 text-sm">
                {sum.tests.map((t) => (
                  <li key={t.test_id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                    <span>
                      <span className="font-medium">{t.title}</span> <span className="text-slate-500">· {t.class_name} · due {t.due_date || "anytime"}</span>
                      {t.status === "draft" && <span className="ml-2 rounded bg-amber-50 px-1.5 py-0.5 text-xs font-semibold text-amber-700">Draft</span>}
                    </span>
                    <span className="flex items-center gap-3">
                      {t.status !== "draft" && <span className="text-slate-600">{t.submitted}/{t.class_size} done</span>}
                      <button onClick={() => setReviewing(t.test_id)} className="text-xs font-semibold text-indigo-600">{t.status === "draft" ? "Review" : "View"}</button>
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Card>
          <Card title="Revision reminders">
            <p className="mb-3 text-sm text-slate-500">Email every student of a class their own weak topics from your tests.</p>
            <div className="flex gap-2 text-sm">
              <select value={remCls} onChange={(e) => setRemCls(e.target.value)} className="flex-1 rounded-lg border border-slate-300 px-3 py-2" aria-label="Class">
                {[...new Set((sum?.tests ?? []).map((t) => t.class_name))].map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
              <button onClick={remind} disabled={remBusy || !sum?.tests.length} className="rounded-lg bg-indigo-600 px-4 py-2 font-semibold text-white disabled:opacity-50">
                {remBusy ? "Sending…" : "Email revision plans"}
              </button>
            </div>
            {remMsg && <p className={`mt-2 text-sm ${remMsg.ok ? "text-emerald-700" : "text-red-600"}`}>{remMsg.text}</p>}
          </Card>
        </div>
      </div>

      {reviewing && (
        <Card title="Review questions">
          <TestReview key={reviewing} tid={reviewing} onDone={(m) => { setReviewing(null); if (m) setOk(m); refresh(); }} />
        </Card>
      )}

      <div className="grid gap-6 md:grid-cols-2">
        <Card title="Where the class struggles">
          {sum && sum.topics.length > 0 ? <TopicChart data={sum.topics} /> : <p className="text-sm text-slate-500">Appears after the first submission.</p>}
        </Card>
        <Card title="Results">
          {sum && sum.results.length > 0 ? (
            <table className="w-full text-sm">
              <thead className="text-left text-slate-500"><tr><th className="pb-2">Student</th><th className="pb-2">Test</th><th className="pb-2">Score</th></tr></thead>
              <tbody>
                {sum.results.map((r, i) => (
                  <tr key={i} className="border-t border-slate-100">
                    <td className="py-2">{r.student}</td>
                    <td className="py-2 text-slate-500">{r.test}</td>
                    <td className="py-2 font-medium">{r.score}/{r.total}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : <p className="text-sm text-slate-500">Results appear here as students submit.</p>}
        </Card>
      </div>
    </div>
  );
}
