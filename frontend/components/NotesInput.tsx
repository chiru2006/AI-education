"use client";
// Paste notes, or upload a PDF / photo / .txt. The backend turns the file into notes text
// (with its pictures) and this box shows how many figures and scanned pages were read.
import { useState } from "react";
import { extractText } from "@/lib/api";

// Upload a PDF / .txt (text extracted on the server) or paste notes.
export default function NotesInput({ value, onChange, label = "Notes" }: { value: string; onChange: (v: string) => void; label?: string }) {
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");

  async function onFile(e: React.ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0];
    e.target.value = "";
    if (!f) return;
    setError("");
    setStatus(`Reading ${f.name}… (pictures and scanned pages take a little longer)`);
    try {
      const r = await extractText(f);
      onChange(r.text);
      const extra = [r.figures ? `${r.figures} picture${r.figures > 1 ? "s" : ""} kept and explained by AI` : "", r.scanned_pages ? `${r.scanned_pages} scanned page${r.scanned_pages > 1 ? "s" : ""}/photo read by AI` : ""].filter(Boolean).join(", ");
      setStatus(`Loaded ${r.filename} (${r.characters.toLocaleString()} characters${extra ? `; ${extra}` : ""}).`);
    } catch (err) {
      setStatus("");
      setError((err as Error).message);
    }
  }

  return (
    <div className="space-y-2">
      <label className="flex cursor-pointer flex-col items-center rounded-xl border-2 border-dashed border-slate-300 p-6 text-center text-sm text-slate-500 hover:border-indigo-400">
        <span className="font-medium text-slate-700">Upload notes (PDF, photo of notes, or .txt)</span>
        <span className="text-xs">Diagrams are kept and explained by AI · or paste notes below</span>
        <input type="file" accept=".pdf,.txt,.md,.png,.jpg,.jpeg,.webp" onChange={onFile} className="hidden" />
      </label>
      {status && <p className="text-xs text-emerald-600">{status}</p>}
      {error && <p className="text-xs text-red-600">{error}</p>}
      <label className="block text-sm font-medium">
        {label}
        <textarea value={value} onChange={(e) => onChange(e.target.value)} rows={6} placeholder="Paste your notes here (full sentences work best)" className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
      </label>
    </div>
  );
}
