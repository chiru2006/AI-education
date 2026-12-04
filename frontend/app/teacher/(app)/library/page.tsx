"use client";
// Library (teacher): upload files for a class: notes, lab manuals, question papers, syllabus ...
// Several files at once. Students of that class see them in their Notes library with the teacher's
// name and can download them.
import { useEffect, useState } from "react";
import Card from "@/components/Card";
import LibraryList from "@/components/LibraryList";
import { libraryFiles, uploadToLibrary } from "@/lib/api";
import { LibraryFile } from "@/lib/types";

const DEFAULT_KINDS = ["Notes", "Lab manual", "Question paper", "Syllabus", "Assignment", "Other"];

export default function TeacherLibrary() {
  const [files, setFiles] = useState<LibraryFile[] | null>(null);
  const [kinds, setKinds] = useState<string[]>(DEFAULT_KINDS);
  const [chosen, setChosen] = useState<File[]>([]);
  const [kind, setKind] = useState("Notes");
  const [subject, setSubject] = useState("");
  const [cls, setCls] = useState("");
  const [title, setTitle] = useState("");
  const [progress, setProgress] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  function refresh() {
    libraryFiles().then((r) => { setFiles(r.files); setKinds(r.kinds); }).catch((e) => setMsg({ ok: false, text: e.message }));
  }
  useEffect(() => { setProgress(""); refresh(); }, []);

  async function upload() {
    setMsg(null);
    if (!chosen.length) return setMsg({ ok: false, text: "Choose one or more files." });
    if (!cls.trim()) return setMsg({ ok: false, text: "Enter the class to share with (e.g. CSE5A)." });

    let done = 0;
    let students = 0;
    let emailed = false;
    const failed: string[] = [];
    for (const [i, file] of chosen.entries()) {
      setProgress(`Uploading ${i + 1} of ${chosen.length}: ${file.name}…`);
      try {
        // a title only makes sense for a single file; several files keep their own names
        const r = await uploadToLibrary(file, { title: chosen.length === 1 ? title : "", kind, subject, class_name: cls });
        done += 1;
        students = r.students;
        emailed = emailed || r.emailed;
      } catch (err) {
        failed.push(`${file.name} (${(err as Error).message})`);
      }
    }
    setProgress("");
    if (done) {
      setMsg({ ok: !failed.length, text: `${done} file${done > 1 ? "s" : ""} shared with ${cls.trim()} (${students} student${students === 1 ? "" : "s"} signed up).` + (emailed ? " Students were emailed." : "") + (failed.length ? ` Not uploaded: ${failed.join(", ")}` : "") });
      setChosen([]);
      setTitle("");
    } else {
      setMsg({ ok: false, text: `Nothing was uploaded: ${failed.join(", ")}` });
    }
    refresh();
  }

  const field = "mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm";
  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Library</h1>
        <p className="text-sm text-slate-500">Upload notes, lab manuals, question papers and more for a class. Students see them in their Notes library with your name and can download them.</p>
      </div>

      <Card title="Upload files">
        <div className="space-y-3 text-sm">
          <label className="flex cursor-pointer flex-col items-center rounded-xl border-2 border-dashed border-slate-300 p-5 text-center text-slate-500 hover:border-indigo-400">
            <span className="font-medium text-slate-700">{chosen.length ? `${chosen.length} file${chosen.length > 1 ? "s" : ""} chosen` : "Choose files (you can select several)"}</span>
            <span className="text-xs">PDF, Word, PowerPoint, Excel, images, text or zip · up to 25 MB each</span>
            <input type="file" multiple accept=".pdf,.txt,.md,.png,.jpg,.jpeg,.webp,.doc,.docx,.ppt,.pptx,.xls,.xlsx,.zip"
              onChange={(e) => setChosen(Array.from(e.target.files ?? []))} className="hidden" />
          </label>
          {chosen.length > 0 && <p className="text-xs text-slate-500">{chosen.map((f) => f.name).join(" · ")}</p>}

          <div className="grid gap-3 sm:grid-cols-2">
            <label className="font-medium">Type
              <select value={kind} onChange={(e) => setKind(e.target.value)} className={field}>
                {kinds.map((k) => <option key={k}>{k}</option>)}
              </select>
            </label>
            <label className="font-medium">Class
              <input value={cls} onChange={(e) => setCls(e.target.value)} placeholder="e.g. CSE5A" className={field} />
            </label>
            <label className="font-medium">Subject (optional)
              <input value={subject} onChange={(e) => setSubject(e.target.value)} placeholder="e.g. DBMS" className={field} />
            </label>
            {chosen.length <= 1 && (
              <label className="font-medium">Title (optional)
                <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Unit 3 – Normalization" className={field} />
              </label>
            )}
          </div>

          {progress && <p className="text-indigo-600">{progress}</p>}
          {msg && <p className={msg.ok ? "text-emerald-600" : "text-red-600"}>{msg.text}</p>}
          <button onClick={upload} disabled={!!progress}
            className="w-full rounded-lg bg-indigo-600 py-2 font-semibold text-white hover:bg-indigo-700 disabled:opacity-60">
            {progress ? "Uploading…" : "Upload and share"}
          </button>
        </div>
      </Card>

      <Card title={`Your files${files ? ` (${files.length})` : ""}`}>
        {files === null ? <p className="text-sm text-slate-500">Loading…</p> : (
          <LibraryList files={files} kinds={kinds} onChanged={refresh} showClass
            empty="No files yet. Upload notes or lab manuals above." />
        )}
      </Card>
    </div>
  );
}
