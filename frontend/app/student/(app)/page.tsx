import Link from "next/link";
import Card from "@/components/Card";
import { assignedTests, recentScores, studentSubjects } from "@/lib/mockData";

export default function StudentDashboard() {
  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold">Welcome back 👋</h1>
        <Link href="/student/practice" className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700">
          + New practice quiz
        </Link>
      </div>

      <div className="grid gap-6 md:grid-cols-2">
        <Card title="Assigned by teachers">
          <ul className="divide-y divide-slate-100">
            {assignedTests.map((t) => (
              <li key={t.id} className="flex items-center justify-between py-2 text-sm">
                <div>
                  <p className="font-medium">{t.title}</p>
                  <p className="text-slate-500">Due {t.due}</p>
                </div>
                <Link href="/student/quiz" className="rounded-md bg-slate-900 px-3 py-1 text-xs font-semibold text-white">
                  Start
                </Link>
              </li>
            ))}
          </ul>
        </Card>

        <Card title="Recent scores">
          <ul className="space-y-2 text-sm">
            {recentScores.map((s) => (
              <li key={s.test} className="flex items-center justify-between">
                <span>{s.test}</span>
                <span className="font-semibold">
                  {s.score}/{s.total}
                </span>
              </li>
            ))}
          </ul>
        </Card>
      </div>

      <Card title="My subjects">
        <div className="space-y-4">
          {studentSubjects.map((s) => (
            <div key={s.name}>
              <div className="mb-1 flex justify-between text-sm">
                <span>{s.name}</span>
                <span className="text-slate-500">{s.progress}%</span>
              </div>
              <div className="h-2 rounded-full bg-slate-100">
                <div className="h-2 rounded-full bg-indigo-500" style={{ width: `${s.progress}%` }} />
              </div>
            </div>
          ))}
        </div>
      </Card>
    </div>
  );
}
