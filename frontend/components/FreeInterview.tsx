"use client";
// Free voice examiner (used when ElevenLabs is unavailable).
// The browser speaks each question (speechSynthesis) and listens to the answer (speech recognition);
// the backend's AI (/interview/turn) decides what the examiner says next.
import { useEffect, useRef, useState } from "react";
import InterviewReport from "@/components/InterviewReport";
import { interviewReview, InterviewReview, interviewTurn, InterviewMode, InterviewReply, InterviewTurn } from "@/lib/api";
import { Lang } from "@/lib/types";

// Free voice mode: the browser speaks (speechSynthesis) and listens (speech recognition);
// the examiner is ClassMind's AI (Gemini, or local Ollama if Gemini is down). No ElevenLabs minutes used.
const LOCALE: Record<Lang, string> = { en: "en-IN", hi: "hi-IN", kn: "kn-IN" };

type SR = { lang: string; interimResults: boolean; continuous: boolean; start: () => void; stop: () => void; abort: () => void;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null;
  onend: (() => void) | null; onerror: ((e: { error: string }) => void) | null };

function pickVoice(lang: Lang) {
  const voices = typeof window !== "undefined" ? window.speechSynthesis?.getVoices() ?? [] : [];
  const code = LOCALE[lang].toLowerCase();
  return voices.find((v) => v.lang.toLowerCase() === code) || voices.find((v) => v.lang.toLowerCase().startsWith(lang)) || null;
}

export default function FreeInterview({ subject, weak, lang, mode, level, context, role, onExit, onReviewed }: {
  subject: string; weak: string; lang: Lang; mode: InterviewMode; level: number; context: string; role: string; onExit?: () => void;
  onReviewed?: () => void;   // the server saved the report to history
}) {
  const [history, setHistory] = useState<InterviewTurn[]>([]);
  const [phase, setPhase] = useState<"idle" | "thinking" | "speaking" | "listening" | "done">("idle");
  const [heard, setHeard] = useState("");
  const [typed, setTyped] = useState("");
  const [qn, setQn] = useState(0);
  const [total, setTotal] = useState(level === 3 ? 6 : 5);
  const [result, setResult] = useState<InterviewReply | null>(null);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const [mic, setMic] = useState(false);
  const [review, setReview] = useState<InterviewReview | null>(null);
  const [reviewing, setReviewing] = useState(false);
  const rec = useRef<SR | null>(null);
  const histRef = useRef<InterviewTurn[]>([]);
  const chat = useRef<HTMLDivElement>(null);
  const canListen = typeof window !== "undefined" && !!((window as unknown as { SpeechRecognition?: unknown; webkitSpeechRecognition?: unknown }).SpeechRecognition || (window as unknown as { webkitSpeechRecognition?: unknown }).webkitSpeechRecognition);

  useEffect(() => () => { window.speechSynthesis?.cancel(); rec.current?.abort(); }, []);
  useEffect(() => { window.speechSynthesis?.getVoices(); }, []);
  useEffect(() => { chat.current?.scrollTo({ top: chat.current.scrollHeight, behavior: "smooth" }); }, [history, heard, phase]);

  function speak(text: string, then: () => void) {
    const synth = window.speechSynthesis;
    const voice = pickVoice(lang);
    if (!synth || (!voice && lang !== "en")) {
      setNote(lang !== "en" ? "Your device has no voice for this language, so read the question on screen." : "");
      then();
      return;
    }
    synth.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = LOCALE[lang];
    if (voice) u.voice = voice;
    u.rate = 1;
    u.onend = then;
    u.onerror = then;
    setPhase("speaking");
    synth.speak(u);
  }

  function listen() {
    if (!canListen) { setPhase("listening"); return; } // typing only
    const C = (window as unknown as { SpeechRecognition?: new () => SR; webkitSpeechRecognition?: new () => SR }).SpeechRecognition
      || (window as unknown as { webkitSpeechRecognition: new () => SR }).webkitSpeechRecognition;
    const r = new C();
    r.lang = LOCALE[lang];
    r.interimResults = true;
    r.continuous = false;
    let finalText = "";
    r.onresult = (e) => {
      let interim = "";
      for (let i = 0; i < e.results.length; i++) {
        const res = e.results[i];
        if (res.isFinal) finalText += res[0].transcript + " ";
        else interim += res[0].transcript;
      }
      setHeard((finalText + interim).trim());
    };
    r.onerror = (e) => { if (e.error === "not-allowed") setError("Microphone blocked. Allow the microphone, or type your answer below."); };
    r.onend = () => { rec.current = null; setMic(false); if (finalText.trim()) send(finalText.trim()); };
    rec.current = r;
    setHeard("");
    setPhase("listening");
    try { r.start(); setMic(true); } catch { /* already started */ }
  }

  async function turn(h: InterviewTurn[]) {
    setPhase("thinking");
    setError("");
    try {
      const r = await interviewTurn({ subject, weak_topics: weak, lang, mode, level, context, role, history: h });
      const next = [...h, { role: "interviewer" as const, text: r.say }];
      histRef.current = next;
      setHistory(next);
      setQn(r.question_number);
      if (r.total) setTotal(r.total);
      if (r.finished) {
        setResult(r);
        speak(r.say, () => setPhase("done"));
      } else {
        speak(r.say, listen);
      }
    } catch (e) {
      setError((e as Error).message);
      setPhase("idle");
    }
  }

  function send(text: string) {
    if (!text.trim()) return;
    rec.current?.stop();
    const h = [...histRef.current, { role: "student" as const, text: text.trim() }];
    histRef.current = h;
    setHistory(h);
    setTyped("");
    setHeard("");
    turn(h);
  }

  // Stop (or finish) and get the written review: every answer judged, with marks and the correct answer.
  async function getReview() {
    window.speechSynthesis?.cancel();
    rec.current?.abort();
    setError("");
    setReviewing(true);
    try {
      const r = await interviewReview({ subject, lang, mode, level, context, role, history: histRef.current });
      setReview(r);
      setPhase("done");
      onReviewed?.();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setReviewing(false);
    }
  }

  function restart() {
    setHistory([]); histRef.current = []; setResult(null); setReview(null); setPhase("idle");
  }

  const answeredOne = history.some((t) => t.role === "student");
  const started = history.length > 0;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
        <span className="rounded bg-emerald-50 px-2 py-0.5 text-xs font-semibold text-emerald-700">Free voice mode · no ElevenLabs minutes used</span>
        {started && phase !== "done" && <span className="text-slate-500">Question {qn} of {total}</span>}
      </div>

      {!started && (
        <div className="space-y-2">
          <p className="text-sm text-slate-600">Your browser reads each question aloud and listens to your answer. Best in Chrome or Edge. Allow the microphone when asked.</p>
          {!canListen && <p className="text-xs text-amber-700">This browser cannot listen, so you will type your answers.</p>}
          <button onClick={() => turn([])} disabled={phase === "thinking"} className="w-full rounded-lg bg-emerald-600 py-2 text-sm font-semibold text-white disabled:opacity-60">
            {phase === "thinking" ? "Starting…" : mode === "viva" ? "Start free viva" : "Start free interview"}
          </button>
        </div>
      )}

      {started && (
        <div ref={chat} className="max-h-96 space-y-2 overflow-y-auto rounded-lg bg-slate-50 p-3 text-sm">
          {history.map((t, i) => (
            <div key={i} className={`max-w-[85%] rounded-lg px-3 py-2 ${t.role === "interviewer" ? "bg-white shadow-sm" : "ml-auto bg-indigo-600 text-white"}`}>
              {t.text}
            </div>
          ))}
          {phase === "thinking" && <div className="text-xs text-slate-400">Interviewer is thinking…</div>}
          {phase === "listening" && heard && <div className="ml-auto max-w-[85%] rounded-lg border border-dashed border-indigo-300 px-3 py-2 text-indigo-700">{heard}</div>}
        </div>
      )}

      {note && <p className="text-xs text-amber-700">{note}</p>}
      {error && (
        <p className="text-sm text-red-600">
          {error}{" "}
          {started && phase === "idle" && <button onClick={() => turn(histRef.current)} className="font-semibold underline">Try again</button>}
        </p>
      )}

      {started && phase !== "done" && (
        <div className="space-y-2">
          <div className="flex flex-wrap gap-2 text-sm">
            {phase === "speaking" && <button onClick={() => { window.speechSynthesis.cancel(); listen(); }} className="rounded-lg border border-slate-300 px-3 py-1.5">Skip reading · answer now</button>}
            {canListen && phase === "listening" && !mic && <button onClick={listen} className="rounded-lg bg-indigo-600 px-3 py-1.5 font-semibold text-white">🎤 Speak my answer</button>}
            {canListen && phase === "listening" && mic && <span className="rounded-lg bg-red-50 px-3 py-1.5 font-semibold text-red-600">● Listening… stop talking to send</span>}
            {answeredOne && (
              <button onClick={getReview} disabled={reviewing || phase === "thinking"} className="ml-auto rounded-lg border border-indigo-300 px-3 py-1.5 font-medium text-indigo-700 disabled:opacity-50">
                {reviewing ? "Checking your answers…" : "End now & get my review"}
              </button>
            )}
          </div>
          <form onSubmit={(e) => { e.preventDefault(); send(typed); }} className="flex gap-2">
            <input value={typed} onChange={(e) => setTyped(e.target.value)} disabled={phase === "thinking"} placeholder="Or type your answer here" className="flex-1 rounded-lg border border-slate-300 px-3 py-2 text-sm" />
            <button disabled={!typed.trim() || phase === "thinking"} className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">Send</button>
          </form>
        </div>
      )}

      {review && (
        <div className="space-y-3">
          <InterviewReport review={review} />
          <button onClick={restart} className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white">{mode === "viva" ? "New viva" : "New interview"}</button>
        </div>
      )}

      {phase === "done" && result && !review && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm">
          <p className="text-3xl font-extrabold text-emerald-700">{result.score_out_of_10 ?? "–"}/10</p>
          {result.strengths.length > 0 && <p className="mt-2"><strong>Did well:</strong> {result.strengths.join("; ")}</p>}
          {result.revise_topics.length > 0 && <p className="mt-1"><strong>{mode === "viva" ? "Revise first:" : "Improve first:"}</strong> {result.revise_topics.join("; ")}</p>}
          <div className="mt-3 flex flex-wrap gap-2">
            <button onClick={getReview} disabled={reviewing} className="rounded-lg bg-indigo-600 px-4 py-2 font-semibold text-white disabled:opacity-60">{reviewing ? "Checking your answers…" : "Get detailed review"}</button>
            <button onClick={restart} className="rounded-lg border border-emerald-300 px-4 py-2 font-semibold text-emerald-700">{mode === "viva" ? "New viva" : "New interview"}</button>
          </div>
        </div>
      )}
      {onExit && <button onClick={onExit} className="text-xs text-slate-500 underline">Try the ElevenLabs voice again</button>}
    </div>
  );
}
