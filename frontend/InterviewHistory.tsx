"use client";
// Every viva / interview report card the student has had, newest first.
// Open one to read it again, delete one, or clear the whole history.
import { useEffect, useState } from "react";
import InterviewReport from "@/components/InterviewReport";
import { clearInterviewHistory, deleteInterviewReview, HistoryItem, interviewHistory } from "@/lib/api";

function when(iso: string) {
  const d = new Date(iso);
  return isNaN(d.getTime()) ? iso : d.toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

function scoreColour(score: number) {
  return score >= 7 ? "bg-emerald-100 text-emerald-800" : score >= 4 ? "bg-amber-100 text-amber-800" : "bg-red-100 text-red-800";
}

export default function InterviewHistory({ reloadKey }: { reloadKey: number }) {
  const [items, setItems] = useState<HistoryItem[] | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [filter, setFilter] = useState<"all" | "viva" | "interview">("all");
  const [error, setError] = useState("");

  useEffect(() => {
    interviewHistory().then(setItems).catch((e) => { setItems([]); setError(e.message); });
  }, [reloadKey]);

  async function remove(id: string) {
    if (!confirm("Delete this report card?")) return;
    try {
      await deleteInterviewReview(id);
      setItems((list) => (list ?? []).filter((x) => x.id !== id));
    } catch (e) { setError((e as Error).message); }
  }

  async function clearAll() {
    if (!confirm("Delete ALL your viva and interview report cards? This cannot be undone.")) return;
    try {
      await clearInterviewHistory();
      setItems([]); setOpen(null);
    } catch (e) { setError((e as Error).message); }
  }

  if (items === null) return <p className="text-sm text-slate-400">Loading…</p>;
  const shown = items.filter((x) => filter === "all" || x.mode === filter);
  return (
    <div className="space-y-3 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex gap-1 rounded-lg bg-slate-100 p-1 text-xs font-medium">
          {(["all", "viva", "interview"] as const).map((f) => (
            <button key={f} onClick={() => setFilter(f)} className={`rounded-md px-3 py-1 capitalize ${filter === f ? "bg-white shadow-sm" : "text-slate-500"}`}>{f}</button>
          ))}
        </div>
        {items.length > 0 && (
          <button onClick={clearAll} className="rounded-md border border-red-200 px-3 py-1 text-xs font-semibold text-red-600 hover:bg-red-50">Clear all history</button>
        )}
      </div>
      {error && <p className="text-red-600">{error}</p>}
      {shown.length === 0 ? (
        <p className="text-slate-500">No report cards yet. Finish a viva or interview and its report is saved here.</p>
      ) : (
        <ul className="space-y-2">
          {shown.map((h) => (
            <li key={h.id} className="rounded-lg border border-slate-200">
              <div className="flex flex-wrap items-center justify-between gap-2 p-3">
                <button onClick={() => setOpen(open === h.id ? null : h.id)} className="flex-1 text-left">
                  <span className="font-medium text-slate-800">{h.mode === "viva" ? "🎓 Viva" : "💼 Interview"} · {h.subject || "General"}</span>
                  <span className="block text-xs text-slate-500">
                    Level {h.level} · {h.voice === "premium" ? "Premium voice" : "Free voice"} · {when(h.created)}
                    {(h.review.lagged?.length ?? 0) > 0 && ` · ${h.review.lagged!.length} weak area${h.review.lagged!.length === 1 ? "" : "s"}`}
                  </span>
                </button>
                <span className={`rounded-full px-2 py-0.5 text-xs font-bold ${scoreColour(h.review.overall_score)}`}>{h.review.overall_score}/10</span>
                <button onClick={() => setOpen(open === h.id ? null : h.id)} className="text-xs font-medium text-indigo-600">{open === h.id ? "Hide" : "Open"}</button>
                <button onClick={() => remove(h.id)} className="text-xs font-medium text-red-600">Delete</button>
              </div>
              {open === h.id && <div className="border-t border-slate-100 p-3"><InterviewReport review={h.review} /></div>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
