"use client";
import { useState } from "react";
import Card from "@/components/Card";
import TopicChart from "@/components/TopicChart";
import { classResults, classWeakTopics } from "@/lib/mockData";

export default function Teacher() {
  const [title, setTitle] = useState("");
  const [cls, setCls] = useState("5th Sem A");
  const [due, setDue] = useState("");
  const [assigned, setAssigned] = useState(false);

  function assign(e: React.FormEvent) {
    e.preventDefault();
    // TODO: POST {BASE}/assign-test (backend notifies students via n8n)
    setAssigned(true);
  }

  const avg = Math.round((classResults.reduce((a, r) => a + r.score / r.total, 0) / classResults.length) * 100);

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold">Teacher dashboard</h1>

      <div className="grid gap-6 md:grid-cols-2">
        <Card title="Assign a test">
          <form onSubmit={assign} className="space-y-3 text-sm">
            <input required value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Test title (e.g. DBMS Unit 2)" className="w-full rounded-lg border border-slate-300 px-3 py-2" />
            <div className="grid grid-cols-2 gap-3">
              <input value={cls} onChange={(e) => setCls(e.target.value)} className="rounded-lg border border-slate-300 px-3 py-2" />
              <input type="date" value={due} onChange={(e) => setDue(e.target.value)} className="rounded-lg border border-slate-300 px-3 py-2" />
            </div>
            <button className="w-full rounded-lg bg-indigo-600 py-2 font-semibold text-white hover:bg-indigo-700">Generate &amp; assign</button>
            {assigned && <p className="text-emerald-600">✓ Assigned to {cls}. Students will be notified.</p>}
          </form>
        </Card>

        <Card title="Class summary">
          <div className="grid grid-cols-3 gap-3 text-center">
            <div><p className="text-3xl font-bold">{classResults.length}</p><p className="text-xs text-slate-500">Submissions</p></div>
            <div><p className="text-3xl font-bold text-indigo-600">{avg}%</p><p className="text-xs text-slate-500">Class average</p></div>
            <div><p className="text-3xl font-bold text-red-500">{classWeakTopics.filter((t) => t.accuracy < 60).length}</p><p className="text-xs text-slate-500">Weak topics</p></div>
          </div>
        </Card>
      </div>

      <div className="grid gap-6 md:grid-cols-2">
        <Card title="Where the class struggles">
          <TopicChart data={classWeakTopics} />
        </Card>
        <Card title="Results">
          <table className="w-full text-sm">
            <thead className="text-left text-slate-500">
              <tr><th className="pb-2">Student</th><th className="pb-2">Score</th></tr>
            </thead>
            <tbody>
              {classResults.map((r) => (
                <tr key={r.student} className="border-t border-slate-100">
                  <td className="py-2">{r.student}</td>
                  <td className="py-2 font-medium">{r.score}/{r.total}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      </div>
    </div>
  );
}
