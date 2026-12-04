"use client";
// Notes box used across the app (practice, courses, tests, viva ...).
// - Upload a PDF / photo / .txt: it is read on the server AND saved in your library,
//   so it is still there on your next login (private to you).
// - Or pick a file you (or your teachers) saved earlier from the library.
// - Or paste notes.
import { useEffect, useState } from "react";
import { libraryFiles, libraryText, uploadToLibrary } from "@/lib/api";
import { LibraryFile } from "@/lib/types";

export default function NotesInput({ value, onChange, label = "Notes" }: { value: string; onChange: (v: string) => void; label?: string }) {
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const [saved, setSaved] = useState<LibraryFile[]>([]);

  function loadLibrary() {
    libraryFiles().then((r) => setSaved(r.files.filter((f) => f.has_text))).catch(() => null);
  }
  useEffect(loadLibrary, []);

  async function onFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setError("");
    setStatus(`Reading ${file.name}… (pictures and scanned pages take a little longer)`);
    try {
      const r = await uploadToLibrary(file, { kind: "Notes" });   // private: no class
      if (!r.text) {
        setStatus("");
        setError("The file was saved, but no text could be read from it. Paste the notes instead.");
        return;
      }
      onChange(r.text);
      const extras = [
        r.figures ? `${r.figures} picture${r.figures > 1 ? "s" : ""} kept and explained by AI` : "",
        r.scanned_pages ? `${r.scanned_pages} scanned page${r.scanned_pages > 1 ? "s" : ""}/photo read by AI` : "",
      ].filter(Boolean).join(", ");
      setStatus(`Loaded ${r.filename} (${r.characters.toLocaleString()} characters${extras ? `; ${extras}` : ""}). Saved in your library.`);
      loadLibrary();
    } catch (err) {
      setStatus("");
      setError((err as Error).message);
    }
  }

  async function onPick(e: React.ChangeEvent<HTMLSelectElement>) {
    const id = e.target.value;
    e.target.value = "";
    if (!id) return;
    setError("");
    setStatus("Loading from your library…");
    try {
      const r = await libraryText(id);
      onChange(r.text);
      setStatus(`Loaded “${r.title}” from your library.`);
    } catch (err) {
      setStatus("");
      setError((err as Error).message);
    }
  }

  return (
    <div className="space-y-2">
      <label className="flex cursor-pointer flex-col items-center rounded-xl border-2 border-dashed border-slate-300 p-6 text-center text-sm text-slate-500 hover:border-indigo-400">
        <span className="font-medium text-slate-700">Upload notes (PDF, photo of notes, or .txt)</span>
        <span className="text-xs">Saved in your library for next time · diagrams are kept and explained by AI</span>
        <input type="file" accept=".pdf,.txt,.md,.png,.jpg,.jpeg,.webp" onChange={onFile} className="hidden" />
      </label>
      {saved.length > 0 && (
        <select defaultValue="" onChange={onPick} aria-label="Use a file from your library" className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm">
          <option value="">…or use a file from your library ({saved.length})</option>
          {saved.map((f) => (
            <option key={f.file_id} value={f.file_id}>
              {f.title} · {f.kind}{f.mine ? "" : ` · from ${f.owner_name}`}
            </option>
          ))}
        </select>
      )}
      {status && <p className="text-xs text-emerald-600">{status}</p>}
      {error && <p className="text-xs text-red-600">{error}</p>}
      <label className="block text-sm font-medium">
        {label}
        <textarea value={value} onChange={(e) => onChange(e.target.value)} rows={6} placeholder="Paste your notes here (full sentences work best)" className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
      </label>
    </div>
  );
}
