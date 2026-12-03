"use client";
// Shows notes text with its pictures: [[img:ID]] markers become images, "Figure: ..." after them becomes the caption.
const BASE = process.env.NEXT_PUBLIC_API_URL;
const MARK = /\[\[img:([0-9a-f]{6,32})\]\](?:[ \t]*Figure:[ \t]*([^\n]*))?/g;

export default function RichNotes({ text, className = "" }: { text: string; className?: string }) {
  const out: React.ReactNode[] = [];
  let last = 0;
  let m: RegExpExecArray | null;
  MARK.lastIndex = 0;
  while ((m = MARK.exec(text))) {
    if (m.index > last) out.push(<span key={`t${last}`}>{text.slice(last, m.index)}</span>);
    out.push(
      <figure key={`f${m.index}`} className="my-3 overflow-hidden rounded-lg border border-slate-200 bg-white">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={`${BASE}/images/${m[1]}`} alt={m[2] || "Figure from the notes"} loading="lazy" className="mx-auto max-h-80 w-auto max-w-full object-contain" />
        {m[2] && <figcaption className="border-t border-slate-100 bg-slate-50 px-3 py-2 text-xs text-slate-600">🖼 {m[2]}</figcaption>}
      </figure>
    );
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push(<span key={`t${last}`}>{text.slice(last)}</span>);
  return <div className={`whitespace-pre-line ${className}`}>{out}</div>;
}
