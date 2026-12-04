"use client";
// Notes library: everything teachers uploaded for this class (notes, lab manuals, question papers ...),
// to read offline or download, plus the student's own saved files (private).
import { useEffect, useState } from "react";
import Card from "@/components/Card";
import LibraryList from "@/components/LibraryList";
import { libraryFiles, uploadToLibrary } from "@/lib/api";
import { LibraryFile } from "@/lib/types";

export default function StudentLibrary() {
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

  const fromTeachers = (files ?? []).filter((f) => !f.mine);
  const mine = (files ?? []).filter((f) => f.mine);
  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Notes library</h1>
        <p className="text-sm text-slate-500">Notes, lab manuals and other files from your teachers, plus your own saved notes. Use any of them for practice, courses or viva from the notes box.</p>
      </div>

      <Card title={`From your teachers${files ? ` (${fromTeachers.length})` : ""}`}>
        {files === null ? <p className="text-sm text-slate-500">Loading…</p> : (
          <LibraryList files={fromTeachers} kinds={kinds} onChanged={refresh}
            empty="Your teachers haven't uploaded any files for your class yet." />
        )}
      </Card>

      <Card title={`My files${files ? ` (${mine.length})` : ""}`}>
        <label className="mb-4 flex cursor-pointer flex-col items-center rounded-xl border-2 border-dashed border-slate-300 p-5 text-center text-sm text-slate-500 hover:border-indigo-400">
          <span className="font-medium text-slate-700">{uploading ? "Uploading…" : "Upload your own notes (you can choose several)"}</span>
          <span className="text-xs">PDF, photo or text · saved on the server, private to you</span>
          <input type="file" multiple disabled={uploading} accept=".pdf,.txt,.md,.png,.jpg,.jpeg,.webp,.doc,.docx,.ppt,.pptx" onChange={upload} className="hidden" />
        </label>
        {msg && <p className={`mb-3 text-sm ${msg.ok ? "text-emerald-600" : "text-red-600"}`}>{msg.text}</p>}
        {files !== null && <LibraryList files={mine} kinds={kinds} onChanged={refresh} empty="Nothing saved yet. Files you upload anywhere in ClassMind appear here." />}
      </Card>
    </div>
  );
}
