// Landing page: choose the Student or the Teacher portal.
import Link from "next/link";

export default function Home() {
  return (
    <main className="mx-auto flex min-h-screen max-w-5xl flex-col justify-center px-4 py-12">
      <p className="text-lg font-bold text-indigo-700">Class<span className="text-slate-900">Mind</span></p>
      <p className="mt-8 text-sm font-semibold uppercase tracking-wide text-indigo-600">AI for Education &amp; Smart Learning</p>
      <h1 className="mt-2 max-w-2xl text-4xl font-extrabold leading-tight">
        Turn any notes into <span className="text-indigo-600">practice</span>, and any result into a plan.
      </h1>
      <p className="mt-4 max-w-2xl text-slate-600">
        AI-made quizzes, instant grading and a gap report that shows exactly what to revise. Teachers see where the whole class struggles.
      </p>
      <div className="mt-10 grid gap-6 md:grid-cols-2">
        <Link href="/student/login" className="group rounded-2xl border border-slate-200 bg-white p-6 shadow-sm hover:border-indigo-400">
          <p className="text-3xl">🎓</p>
          <h2 className="mt-2 text-xl font-bold">I&apos;m a student</h2>
          <p className="mt-1 text-sm text-slate-500">Practise, take assigned tests, see your gap report.</p>
          <p className="mt-4 text-sm font-semibold text-indigo-600 group-hover:underline">Student login →</p>
        </Link>
        <Link href="/teacher/login" className="group rounded-2xl border border-slate-200 bg-white p-6 shadow-sm hover:border-emerald-400">
          <p className="text-3xl">🧑‍🏫</p>
          <h2 className="mt-2 text-xl font-bold">I&apos;m a teacher</h2>
          <p className="mt-1 text-sm text-slate-500">Assign tests and track class performance.</p>
          <p className="mt-4 text-sm font-semibold text-emerald-600 group-hover:underline">Teacher login →</p>
        </Link>
      </div>
    </main>
  );
}
