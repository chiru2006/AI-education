"use client";
// Notes library, with side tabs:
//   My notes         - the student's own saved files (shown first, private)
//   From teachers    - notes, lab manuals, question papers ... shared with the class (download)
import { useEffect, useState } from "react";
import Card from "@/components/Card";
import LibraryList from "@/components/LibraryList";
import { libraryFiles, uploadToLibrary } from "@/lib/api";
import { LibraryFile } from "@/lib/types";

type Tab = "mine" | "teachers";
const TABS: { id: Tab; label: string; hint: string }[] = [
  { id: "mine", label: "My notes", hint: "Your saved files" },
  { id: "teachers", label: "From teachers", hint: "Notes, lab manuals, papers" },
];

export default function StudentLibrary() {
  const [tab, setTab] = useState<Tab>("mine");
  const [files, setFiles] = useState<LibraryFile[] | null>(null);
  const [kinds, setKinds] = useState<string[]>([]);
  const [uploading, setUploading] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  function refresh() {
    libraryFiles().then((r) => { setFiles(r.files); setKinds(r.kinds); }).catch((e) => setMsg({ ok: false, text: e.message }));
  }
  useEffect(() => { setUploading(false); refresh(); }, []);

  async function upload(e: React.ChangeEvent<HTMLInputElement>) {
    const chosen = Array.from(e.target.files ?? []);
    e.target.value = "";
    if (!chosen.length) return;
    setMsg(null);
    setUploading(true);
    let done = 0;
    for (const file of chosen) {
      try {
        await uploadToLibrary(file, { kind: "Notes" });
        done += 1;
      } catch (err) {
        setMsg({ ok: false, text: `${file.name}: ${(err as Error).message}` });
      }
    }
    setUploading(false);
    if (done) setMsg({ ok: true, text: `${done} file${done > 1 ? "s" : ""} saved. Only you can see them.` });
    refresh();
  }

  const mine = (files ?? []).filter((f) => f.mine);
  const fromTeachers = (files ?? []).filter((f) => !f.mine);
  const counts: Record<Tab, number | null> = { mine: files ? mine.length : null, teachers: files ? fromTeachers.length : null };

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Notes library</h1>
        <p className="text-sm text-slate-500">Your notes and everything your teachers shared, saved on the server. To practise on them, go to Practice.</p>
      </div>

      <div className="flex flex-col gap-5 md:flex-row">
        <nav aria-label="Library sections" className="flex gap-2 md:w-52 md:flex-col">
          {TABS.map((t) => (
            <button key={t.id} onClick={() => setTab(t.id)} aria-current={tab === t.id ? "page" : undefined}
              className={`flex-1 rounded-xl border px-3 py-2.5 text-left text-sm md:flex-none ${tab === t.id ? "border-indigo-500 bg-indigo-50 text-indigo-800" : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"}`}>
              <span className="block font-semibold">{t.label}{counts[t.id] !== null && ` (${counts[t.id]})`}</span>
              <span className="hidden text-xs text-slate-500 sm:block">{t.hint}</span>
            </button>
          ))}
        </nav>

        <div className="min-w-0 flex-1">
          {tab === "mine" && (
            <Card title="My notes">
              <label className="mb-4 flex cursor-pointer flex-col items-center rounded-xl border-2 border-dashed border-slate-300 p-5 text-center text-sm text-slate-500 hover:border-indigo-400">
                <span className="font-medium text-slate-700">{uploading ? "Uploading…" : "Upload your notes (you can choose several)"}</span>
                <span className="text-xs">PDF, photo, text or Word · saved on the server, private to you</span>
                <input type="file" multiple disabled={uploading} accept=".pdf,.txt,.md,.png,.jpg,.jpeg,.webp,.doc,.docx,.ppt,.pptx" onChange={upload} className="hidden" />
              </label>
              {msg && <p className={`mb-3 text-sm ${msg.ok ? "text-emerald-600" : "text-red-600"}`}>{msg.text}</p>}
              {files === null ? <p className="text-sm text-slate-500">Loading…</p> : (
                <LibraryList files={mine} kinds={kinds} onChanged={refresh} empty="Nothing saved yet. Files you upload anywhere in ClassMind appear here." />
              )}
            </Card>
          )}

          {tab === "teachers" && (
            <Card title="From your teachers">
              {files === null ? <p className="text-sm text-slate-500">Loading…</p> : (
                <LibraryList files={fromTeachers} kinds={kinds} onChanged={refresh}
                  empty="Your teachers haven't uploaded any files for your class yet." />
              )}
            </Card>
          )}

        </div>
      </div>
    </div>
  );
}
