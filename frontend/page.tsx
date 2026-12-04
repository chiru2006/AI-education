"use client";
import { useEffect, useRef, useState } from "react";
import Card from "@/components/Card";
import FreeInterview from "@/components/FreeInterview";
import InterviewHistory from "@/components/InterviewHistory";
import InterviewReport from "@/components/InterviewReport";
import NotesInput from "@/components/NotesInput";
import { classNotes, getMyNote, InterviewMode, interviewPrepare, InterviewReview, LaggedArea, myAttempts, myGapReport, myNotes, ReviewedQuestion, saveInterviewReview } from "@/lib/api";
import { currentUser } from "@/lib/auth";
import { ClassNotes, Lang, LANGS, Note } from "@/lib/types";

// Viva (from notes) and Job interview (from resume), 3 difficulty levels.
// Premium voice: ElevenLabs agent. If it cannot load (or minutes run out) the page switches to
// Free voice mode (browser voice + ClassMind AI: Gemini, then a second cloud AI, then local Ollama).
const AGENT_ID = process.env.NEXT_PUBLIC_ELEVENLABS_AGENT_ID || "agent_0201m8y2dtsxfynsr4evkp3z08r3";
const WIDGET_SRC = "https://unpkg.com/@elevenlabs/convai-widget-embed";
const FREE_KEY = "cm_voice_free_until";

const LEVELS = [
  { n: 1, name: "Level 1 · Basic", desc: "Clear questions on fundamentals and definitions." },
  { n: 2, name: "Level 2 · Intermediate", desc: "Why/how questions, comparisons, examples and follow-ups." },
  { n: 3, name: "Level 3 · Advanced", desc: "Twisted, tricky and scenario questions; your answers get challenged." },
];

function firstMessage(mode: InterviewMode, lang: Lang, name: string, topic: string, level: number) {
  if (mode === "viva") {
    return {
      en: `Hi ${name}, I'm your ClassMind examiner. Today we'll do a level ${level} viva on ${topic}, based on your notes. I'll ask one question at a time, so take your time and explain your thinking. Ready to begin?`,
      hi: `नमस्ते ${name}, मैं आपका ClassMind examiner हूँ। आज हम आपके notes के आधार पर ${topic} पर level ${level} का viva करेंगे। मैं एक-एक करके सवाल पूछूँगा, आराम से सोचकर जवाब दीजिए। शुरू करें?`,
      kn: `ನಮಸ್ಕಾರ ${name}, ನಾನು ನಿಮ್ಮ ClassMind examiner. ಇಂದು ನಿಮ್ಮ notes ಆಧಾರದ ಮೇಲೆ ${topic} ಬಗ್ಗೆ level ${level} viva ಮಾಡೋಣ. ನಾನು ಒಂದೊಂದೇ ಪ್ರಶ್ನೆ ಕೇಳುತ್ತೇನೆ, ಯೋಚಿಸಿ ಉತ್ತರಿಸಿ. ಪ್ರಾರಂಭಿಸೋಣವೇ?`,
    }[lang];
  }
  const role = topic ? ` for the ${topic} role` : "";
  return {
    en: `Hi ${name}, I'm your ClassMind interviewer. This is a level ${level} mock interview${role}. I've gone through your resume, and I'll ask one question at a time. Ready to begin?`,
    hi: `नमस्ते ${name}, मैं आपका ClassMind interviewer हूँ। यह${topic ? ` ${topic} role के लिए` : ""} level ${level} का mock interview है। मैंने आपका resume देखा है, मैं एक-एक करके सवाल पूछूँगा। शुरू करें?`,
    kn: `ನಮಸ್ಕಾರ ${name}, ನಾನು ನಿಮ್ಮ ClassMind interviewer. ಇದು${topic ? ` ${topic} role ಗಾಗಿ` : ""} level ${level} mock interview. ನಾನು ನಿಮ್ಮ resume ನೋಡಿದ್ದೇನೆ, ಒಂದೊಂದೇ ಪ್ರಶ್ನೆ ಕೇಳುತ್ತೇನೆ. ಪ್ರಾರಂಭಿಸೋಣವೇ?`,
  }[lang];
}

function freeRemembered() {
  try { return Number(localStorage.getItem(FREE_KEY) || 0) > Date.now(); } catch { return false; }
}

// The ElevenLabs agent calls its "show_review" tool at the end of the session with the written review.
// Turn what it sends into the same report shape the free voice mode uses.
type AgentReview = {
  overall_score?: number; summary?: string; strengths?: string; improve?: string;
  questions?: Partial<ReviewedQuestion>[]; lagged?: Partial<LaggedArea>[];
};

function toReview(params: AgentReview, mode: InterviewMode, level: number): InterviewReview {
  const questions: ReviewedQuestion[] = (params.questions ?? []).map((q) => {
    const verdict = String(q.verdict ?? "").toLowerCase();
    return {
      question: String(q.question ?? ""),
      your_answer: String(q.your_answer ?? ""),
      verdict: verdict.includes("part") ? "partly correct" : verdict.startsWith("correct") ? "correct" : "wrong",
      marks: Math.max(0, Math.min(10, Math.round(Number(q.marks) || 0))),
      what_was_right: String(q.what_was_right ?? ""),
      what_was_missing: String(q.what_was_missing ?? ""),
      model_answer: String(q.model_answer ?? ""),
    };
  });
  const average = questions.length ? questions.reduce((sum, q) => sum + q.marks, 0) / questions.length : Number(params.overall_score) || 0;
  const list = (text?: string) => (text ?? "").split("|").map((x) => x.trim()).filter(Boolean);
  return {
    mode, level, answered: questions.length, total: level === 3 ? 6 : 5,
    overall_score: Math.round(average * 10) / 10,          // always matches the marks in the table
    correct: questions.filter((q) => q.verdict === "correct").length,
    partly: questions.filter((q) => q.verdict === "partly correct").length,
    wrong: questions.filter((q) => q.verdict === "wrong").length,
    questions, strengths: list(params.strengths), improve: list(params.improve), summary: String(params.summary ?? ""),
    lagged: (params.lagged ?? []).filter((l) => l && (l.area || l.issue))
      .map((l) => ({ area: String(l.area ?? ""), issue: String(l.issue ?? ""), fix: String(l.fix ?? "") })),
  };
}

type Source = { key: string; label: string; group: string; load: () => Promise<{ title: string; text: string }> };

export default function Interview() {
  const user = currentUser();
  const box = useRef<HTMLDivElement>(null);
  const [mode, setMode] = useState<InterviewMode>("viva");
  const [level, setLevel] = useState(1);
  const [lang, setLang] = useState<Lang>("en");
  const [voice, setVoice] = useState<"premium" | "free">("premium");
  // viva
  const [subject, setSubject] = useState("");
  const [subjects, setSubjects] = useState<string[]>([]);
  const [weak, setWeak] = useState<string[]>([]);
  const [sources, setSources] = useState<Source[]>([]);
  const [sourceKey, setSourceKey] = useState("upload");
  const [vivaText, setVivaText] = useState("");
  // interview
  const [role, setRole] = useState("");
  const [resume, setResume] = useState("");
  // session
  const [context, setContext] = useState("");
  const [contextSource, setContextSource] = useState<"ai" | "text" | "">("");
  const [preparing, setPreparing] = useState(false);
  const [started, setStarted] = useState(false);
  const [info, setInfo] = useState("");
  const [error, setError] = useState("");
  const [review, setReview] = useState<InterviewReview | null>(null);   // written report from the ElevenLabs examiner
  const [historyKey, setHistoryKey] = useState(0);                         // bump to reload the history list

  useEffect(() => {
    setStarted(false); setPreparing(false);
    if (freeRemembered()) setVoice("free");
    myAttempts().then((r) => setSubjects(r.subjects.map((x) => x.subject))).catch(() => null);
    myGapReport().then((t) => setWeak(t.filter((x) => x.status === "weak").map((x) => `${x.topic} (${x.accuracy}%)`))).catch(() => null);
    Promise.all([myNotes().catch(() => [] as Note[]), classNotes().catch(() => [] as ClassNotes[])]).then(([mine, cls]) => {
      const list: Source[] = [];
      for (const c of cls) {
        list.push({ key: `c:${c.notes_id}`, group: "Class notes from teachers", label: `${c.title} (all ${c.kind === "notes" ? "parts" : "weeks"})`,
          load: async () => ({ title: c.title, text: c.parts.map((p) => p.text).join("\n\n") }) });
        for (const p of c.parts) {
          list.push({ key: `c:${c.notes_id}:${p.week}`, group: "Class notes from teachers", label: `${c.title} – ${c.kind === "notes" ? "Part" : "Week"} ${p.week}: ${p.title}`,
            load: async () => ({ title: `${c.title} – ${p.title}`, text: p.text }) });
        }
      }
      for (const n of mine) list.push({ key: `m:${n.note_id}`, group: "My saved notes", label: n.title, load: () => getMyNote(n.note_id) });
      setSources(list);
      if (list[0]) setSourceKey(list[0].key);
    });
  }, []);

  function reset() {
    if (box.current) box.current.innerHTML = "";
    setStarted(false); setContext(""); setContextSource(""); setInfo(""); setReview(null);
  }

  function switchToFree(reason: string) {
    try { localStorage.setItem(FREE_KEY, String(Date.now() + 6 * 3600 * 1000)); } catch { /* ignore */ }
    if (box.current) box.current.innerHTML = "";
    setVoice("free");
    setInfo(reason);
  }

  async function prepare() {
    setError(""); setInfo("");
    let text = "", topic = "";
    try {
      if (mode === "viva") {
        if (sourceKey === "upload") {
          text = vivaText;
          topic = subject.trim();
        } else {
          const s = sources.find((x) => x.key === sourceKey);
          if (!s) return setError("Choose the notes for your viva.");
          const n = await s.load();
          text = n.text;
          topic = subject.trim() || n.title;
          if (!subject.trim()) setSubject(n.title);
        }
        if (text.trim().length < 30) return setError("Choose notes, or upload / paste your notes for the viva.");
      } else {
        text = resume;
        topic = role.trim();
        if (text.trim().length < 30) return setError("Upload your resume (PDF or photo) or paste it.");
      }
      setPreparing(true);
      const r = await interviewPrepare({ mode, text, subject: topic, role: role.trim() });
      setContext(r.context);
      setContextSource(r.source);
      start(r.context, topic);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setPreparing(false);
    }
  }

  function start(ctx: string, topic: string) {
    setStarted(true);
    if (voice === "free" || !box.current) return;
    let failed = false;
    if (!document.querySelector(`script[src="${WIDGET_SRC}"]`)) {
      const s = document.createElement("script");
      s.src = WIDGET_SRC;
      s.async = true;
      s.onerror = () => { failed = true; switchToFree("The ElevenLabs voice could not load, so we switched to free voice mode automatically."); };
      document.body.appendChild(s);
    }
    const timer = setTimeout(() => {
      if (!failed && !customElements.get("elevenlabs-convai")) switchToFree("The ElevenLabs voice did not respond, so we switched to free voice mode automatically.");
    }, 12000);
    customElements.whenDefined("elevenlabs-convai").then(() => clearTimeout(timer));
    box.current.innerHTML = "";
    const el = document.createElement("elevenlabs-convai");
    el.setAttribute("agent-id", AGENT_ID);
    el.setAttribute("variant", "full");
    el.setAttribute("override-language", lang);
    el.setAttribute("override-first-message", firstMessage(mode, lang, user?.name || "Student", topic || (mode === "viva" ? "your subject" : ""), level));
    el.setAttribute("dynamic-variables", JSON.stringify({
      student_name: user?.name || "Student",
      session_type: mode,
      subject: topic || (mode === "viva" ? "the subject in the notes" : "a software / engineering role"),
      level: String(level),
      weak_topics: mode === "viva" && weak.length ? weak.slice(0, 5).join(", ") : "none",
      context: ctx.slice(0, 3000),
    }));
    // let the agent show its written report on this page (its "show_review" client tool)
    el.addEventListener("elevenlabs-convai:call", (event) => {
      const detail = (event as CustomEvent<{ config: { clientTools?: Record<string, (p: AgentReview) => string> } }>).detail;
      detail.config.clientTools = {
        ...(detail.config.clientTools ?? {}),
        show_review: (params: AgentReview) => {
          const report = toReview(params, mode, level);
          setReview(report);
          saveInterviewReview({ mode, level, subject: (topic || "").slice(0, 120), review: report })
            .then(() => setHistoryKey((k) => k + 1)).catch(() => null);
          return "The report is shown on the student's screen.";
        },
      };
    });
    setReview(null);
    box.current.appendChild(el);
  }

  const groups = Array.from(new Set(sources.map((s) => s.group)));
  const topicLabel = mode === "viva" ? subject.trim() || sources.find((s) => s.key === sourceKey)?.label || "" : role.trim();
  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Viva & Interview practice</h1>
        <p className="text-sm text-slate-500">Talk to an AI examiner. Practise a <strong>viva</strong> on your notes, or a <strong>job interview</strong> on your resume, at three difficulty levels.</p>
      </div>

      <div className="grid grid-cols-2 gap-2 rounded-xl bg-slate-100 p-1 text-sm font-semibold">
        {([["viva", "🎓 Viva (from notes)"], ["interview", "💼 Job interview (from resume)"]] as const).map(([m, label]) => (
          <button key={m} onClick={() => { setMode(m); reset(); }} className={`rounded-lg py-2 ${mode === m ? "bg-white shadow-sm" : "text-slate-500"}`}>{label}</button>
        ))}
      </div>

      <Card title={mode === "viva" ? "1. Choose your notes" : "1. Add your resume"}>
        <div className="space-y-3 text-sm">
          {mode === "viva" ? (
            <>
              <label className="block font-medium">Notes for the viva
                <select value={sourceKey} onChange={(e) => { setSourceKey(e.target.value); reset(); }} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2">
                  {groups.map((g) => (
                    <optgroup key={g} label={g}>
                      {sources.filter((s) => s.group === g).map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
                    </optgroup>
                  ))}
                  <option value="upload">Upload or paste new notes…</option>
                </select>
              </label>
              {sourceKey === "upload" && <NotesInput value={vivaText} onChange={setVivaText} label="Notes" />}
              <label className="block font-medium">Subject (optional)
                <input list="cm-subjects" value={subject} onChange={(e) => setSubject(e.target.value)} placeholder="e.g. DBMS" className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2" />
                <datalist id="cm-subjects">{subjects.map((s) => <option key={s} value={s} />)}</datalist>
              </label>
              {weak.length > 0 && <p className="text-xs text-slate-500">Your weak topics (asked first if they are in these notes): {weak.slice(0, 5).join(", ")}</p>}
            </>
          ) : (
            <>
              <label className="block font-medium">Role you are preparing for (optional)
                <input value={role} onChange={(e) => setRole(e.target.value)} placeholder="e.g. Software Engineer Intern, Data Analyst" className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2" />
              </label>
              <NotesInput value={resume} onChange={setResume} label="Resume" />
              <p className="text-xs text-slate-500">Your resume is only used for this practice interview and is not shown to teachers.</p>
            </>
          )}
        </div>
      </Card>

      <Card title="2. Difficulty, language and voice">
        <div className="space-y-4 text-sm">
          <div className="grid gap-2 sm:grid-cols-3">
            {LEVELS.map((l) => (
              <button key={l.n} onClick={() => { setLevel(l.n); reset(); }}
                className={`rounded-xl border p-3 text-left ${level === l.n ? (l.n === 3 ? "border-red-500 bg-red-50" : l.n === 2 ? "border-amber-500 bg-amber-50" : "border-emerald-500 bg-emerald-50") : "border-slate-200 hover:bg-slate-50"}`}>
                <span className="block font-semibold">{l.name}</span>
                <span className="block text-xs text-slate-600">{l.desc}</span>
              </button>
            ))}
          </div>
          <div className="grid grid-cols-2 gap-3">
            <label className="font-medium">Language
              <select value={lang} onChange={(e) => { setLang(e.target.value as Lang); reset(); }} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2" aria-label="Interview language">
                {LANGS.map((l) => <option key={l.value} value={l.value}>{l.label}</option>)}
              </select>
            </label>
            <div>
              <span className="font-medium">Voice</span>
              <div className="mt-1 flex gap-1 rounded-lg bg-slate-100 p-1 text-xs font-medium">
                <button onClick={() => { try { localStorage.removeItem(FREE_KEY); } catch { /* ignore */ } setVoice("premium"); reset(); }} className={`flex-1 rounded-md py-1.5 ${voice === "premium" ? "bg-white shadow-sm" : "text-slate-500"}`}>Premium (ElevenLabs)</button>
                <button onClick={() => { setVoice("free"); reset(); }} className={`flex-1 rounded-md py-1.5 ${voice === "free" ? "bg-white shadow-sm" : "text-slate-500"}`}>Free voice</button>
              </div>
            </div>
          </div>
          {error && <p className="text-red-600">{error}</p>}
          <button onClick={prepare} disabled={preparing} className="w-full rounded-lg bg-indigo-600 py-2 font-semibold text-white hover:bg-indigo-700 disabled:opacity-60">
            {preparing ? (mode === "viva" ? "Reading your notes…" : "Reading your resume…") : started ? "Prepare again" : mode === "viva" ? "Prepare viva" : "Prepare interview"}
          </button>
        </div>
      </Card>

      <Card title="3. Talk to the examiner">
        {info && <p className="mb-3 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">{info}</p>}
        {!started && <p className="text-sm text-slate-500">Prepare the session first. Allow microphone access when your browser asks; use headphones in a noisy room.</p>}
        {started && context && (
          <details className="mb-3 rounded-lg bg-slate-50 p-3 text-xs text-slate-600">
            <summary className="cursor-pointer font-medium">{mode === "viva" ? "What the examiner will ask from" : "What the interviewer read from your resume"} {contextSource === "ai" ? "(AI summary)" : "(the AI was busy, so the beginning of your text is used)"}</summary>
            <p className="mt-2 whitespace-pre-line">{context}</p>
          </details>
        )}
        {started && voice === "premium" && (
          <div className="space-y-2 text-sm text-slate-600">
            <p>Click <span className="font-semibold">Start</span> at the bottom right of the screen and speak your answers. At the end your <strong>written report card</strong> (score, where you lagged and what to improve) appears here; nothing is read aloud. To stop early, say &quot;please end and give my review&quot;.</p>
            <button onClick={() => switchToFree("Switched to free voice mode.")} className="text-xs font-medium text-indigo-600 underline">Voice not starting or out of free minutes? Switch to free voice mode</button>
          </div>
        )}
        <div ref={box} className={voice === "premium" ? "" : "hidden"} />
        {review && voice === "premium" && (
          <div className="mt-4 border-t border-slate-100 pt-4">
            <h3 className="mb-3 text-base font-semibold">Your report card</h3>
            <InterviewReport review={review} />
          </div>
        )}
        {started && voice === "free" && (
          <FreeInterview key={`${mode}-${level}-${lang}-${context.length}`} subject={topicLabel} weak={mode === "viva" ? weak.slice(0, 5).join(", ") : ""} lang={lang}
            mode={mode} level={level} context={context} role={role.trim()} onReviewed={() => setHistoryKey((k) => k + 1)} onExit={() => { try { localStorage.removeItem(FREE_KEY); } catch { /* ignore */ } setVoice("premium"); reset(); }} />
        )}
      </Card>

      <Card title="My report history">
        <InterviewHistory reloadKey={historyKey} />
      </Card>
    </div>
  );
}
