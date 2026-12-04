"use client";
// A list of library files grouped by type (Notes, Lab manual, Question paper ...),
// each with who uploaded it, a Download button and (for your own files) Delete.
import { useState } from "react";
import { deleteLibraryFile, downloadLibraryFile } from "@/lib/api";
import { LibraryFile } from "@/lib/types";

function size(bytes: number) {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export default function LibraryList({ files, kinds, onChanged, showClass = false, empty }: {
  files: LibraryFile[]; kinds: string[]; onChanged: () => void; showClass?: boolean; empty: string;
}) {
  const [filter, setFilter] = useState("All");
  const [working, setWorking] = useState<string | null>(null);
  const [error, setError] = useState("");

  const present = kinds.filter((k) => files.some((f) => f.kind === k));
  const shown = filter === "All" ? files : files.filter((f) => f.kind === filter);

  async function download(f: LibraryFile) {
    setError("");
    setWorking(f.file_id);
    try {
      await downloadLibraryFile(f.file_id, f.filename);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setWorking(null);
    }
  }

  async function remove(f: LibraryFile) {
    if (!confirm(`Delete "${f.title}"?${f.shared ? " Students will no longer see it." : ""}`)) return;
    setWorking(f.file_id);
    await deleteLibraryFile(f.file_id).catch((e) => setError(e.message));
    setWorking(null);
    onChanged();
  }

  if (!files.length) return <p className="text-sm text-slate-500">{empty}</p>;
  return (
    <div className="space-y-3">
      {present.length > 1 && (
        <div className="flex flex-wrap gap-2 text-xs font-medium">
          {["All", ...present].map((k) => (
            <button key={k} onClick={() => setFilter(k)}
              className={`rounded-full border px-3 py-1 ${filter === k ? "border-indigo-500 bg-indigo-50 text-indigo-700" : "border-slate-200 text-slate-600"}`}>
              {k}
            </button>
          ))}
        </div>
      )}
      {error && <p className="text-sm text-red-600">{error}</p>}
      <ul className="divide-y divide-slate-100">
        {shown.map((f) => (
          <li key={f.file_id} className="flex flex-wrap items-center justify-between gap-3 py-3">
            <div className="min-w-0">
              <p className="font-medium text-slate-800">{f.title}</p>
              <p className="text-xs text-slate-500">
                <span className="rounded bg-slate-100 px-1.5 py-0.5 font-medium text-slate-600">{f.kind}</span>
                {f.subject && <> · {f.subject}</>}
                {" · "}{f.mine ? "uploaded by you" : `by ${f.owner_name}`}
                {showClass && (f.shared ? <> · shared with {f.class_name}</> : <> · private</>)}
                {" · "}{f.filename} · {size(f.size)} · {new Date(f.created).toLocaleDateString()}
              </p>
            </div>
            <div className="flex gap-2">
              <button onClick={() => download(f)} disabled={working === f.file_id}
                className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-60">
                {working === f.file_id ? "…" : "Download"}
              </button>
              {f.mine && (
                <button onClick={() => remove(f)} disabled={working === f.file_id}
                  className="rounded-lg border border-red-200 px-3 py-1.5 text-xs text-red-600 disabled:opacity-60">Delete</button>
              )}
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
