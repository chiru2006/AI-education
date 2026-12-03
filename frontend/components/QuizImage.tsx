"use client";
// The diagram a question is about (from the notes). Tap to open it full size.
const BASE = process.env.NEXT_PUBLIC_API_URL;

export default function QuizImage({ id, small = false }: { id?: string | null; small?: boolean }) {
  if (!id) return null;
  const src = `${BASE}/images/${id}`;
  return (
    <a href={src} target="_blank" rel="noreferrer" className="mb-3 block overflow-hidden rounded-lg border border-slate-200 bg-white" title="Open full size">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={src} alt="Figure for this question" className={`mx-auto w-auto max-w-full object-contain ${small ? "max-h-40" : "max-h-72"}`} />
    </a>
  );
}
