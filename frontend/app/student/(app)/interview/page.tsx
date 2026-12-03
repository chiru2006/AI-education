"use client";
import { useEffect, useRef, useState } from "react";
import Card from "@/components/Card";
import FreeInterview from "@/components/FreeInterview";
import { myAttempts, myGapReport } from "@/lib/api";
import { currentUser } from "@/lib/auth";
import { Lang, LANGS } from "@/lib/types";

// Premium voice: ElevenLabs agent "ClassMind Mock Interviewer". If it cannot load (or the free minutes run out),
// the page switches to Free voice mode (browser voice + ClassMind AI: Gemini, then local Ollama).
const AGENT_ID = process.env.NEXT_PUBLIC_ELEVENLABS_AGENT_ID || "agent_0201m8y2dtsxfynsr4evkp3z08r3";
const WIDGET_SRC = "https://unpkg.com/@elevenlabs/convai-widget-embed";
const FREE_KEY = "cm_voice_free_until";

const FIRST: Record<Lang, (n: string, s: string) => string> = {
  en: (n, s) => `Hi ${n}, I'm your ClassMind interviewer. Today we'll do a short viva on ${s}. I'll ask one question at a time, so take your time and explain your thinking. Ready to begin?`,
  hi: (n, s) => `नमस्ते ${n}, मैं आपका ClassMind interviewer हूँ। आज हम ${s} पर एक छोटा viva करेंगे। मैं एक-एक करके सवाल पूछूँगा, आराम से सोचकर जवाब दीजिए। शुरू करें?`,
  kn: (n, s) => `ನಮಸ್ಕಾರ ${n}, ನಾನು ನಿಮ್ಮ ClassMind interviewer. ಇಂದು ನಾವು ${s} ಬಗ್ಗೆ ಒಂದು ಚಿಕ್ಕ viva ಮಾಡೋಣ. ನಾನು ಒಂದೊಂದೇ ಪ್ರಶ್ನೆ ಕೇಳುತ್ತೇನೆ, ಯೋಚಿಸಿ ಉತ್ತರಿಸಿ. ಪ್ರಾರಂಭಿಸೋಣವೇ?`,
};

function freeRemembered() {
  try { return Number(localStorage.getItem(FREE_KEY) || 0) > Date.now(); } catch { return false; }
}

export default function Interview() {
  const user = currentUser();
  const box = useRef<HTMLDivElement>(null);
  const [subjects, setSubjects] = useState<string[]>([]);
  const [subject, setSubject] = useState("");
  const [weak, setWeak] = useState<string[]>([]);
  const [lang, setLang] = useState<Lang>("en");
  const [mode, setMode] = useState<"premium" | "free">("premium");
  const [started, setStarted] = useState(false);
  const [info, setInfo] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    setStarted(false);
    if (freeRemembered()) { setMode("free"); setInfo("Using free voice mode (the ElevenLabs voice was unavailable recently)."); }
    myAttempts().then((r) => {
      const s = r.subjects.map((x) => x.subject);
      setSubjects(s);
      if (s[0]) setSubject((cur) => cur || s[0]);
    }).catch((e) => setError(e.message));
    myGapReport().then((t) => setWeak(t.filter((x) => x.status === "weak").map((x) => `${x.topic} (${x.accuracy}%)`))).catch(() => null);
  }, []);

  function switchToFree(reason: string, remember = true) {
    if (remember) { try { localStorage.setItem(FREE_KEY, String(Date.now() + 6 * 3600 * 1000)); } catch { /* ignore */ } }
    if (box.current) box.current.innerHTML = "";
    setMode("free");
    setStarted(true);
    setInfo(reason);
  }

  function backToPremium() {
    try { localStorage.removeItem(FREE_KEY); } catch { /* ignore */ }
    setMode("premium");
    setStarted(false);
    setInfo("");
  }

  function start() {
    setError("");
    setInfo("");
    if (!subject.trim()) return setError("Choose or type the subject for the interview.");
    if (mode === "free") { setStarted(true); return; }
    if (!box.current) return;
    let failed = false;
    if (!document.querySelector(`script[src="${WIDGET_SRC}"]`)) {
      const s = document.createElement("script");
      s.src = WIDGET_SRC;
      s.async = true;
      s.onerror = () => { failed = true; switchToFree("The ElevenLabs voice could not load, so we switched to free voice mode automatically."); };
      document.body.appendChild(s);
    }
    // if the widget doesn't appear in 12 seconds (blocked, offline, service down), switch automatically
    const timer = setTimeout(() => {
      if (!failed && !customElements.get("elevenlabs-convai")) switchToFree("The ElevenLabs voice did not respond, so we switched to free voice mode automatically.");
    }, 12000);
    customElements.whenDefined("elevenlabs-convai").then(() => clearTimeout(timer));
    box.current.innerHTML = "";
    const el = document.createElement("elevenlabs-convai");
    el.setAttribute("agent-id", AGENT_ID);
    el.setAttribute("variant", "full");
    el.setAttribute("override-language", lang);
    el.setAttribute("override-first-message", FIRST[lang](user?.name || "Student", subject.trim()));
    el.setAttribute("dynamic-variables", JSON.stringify({
      student_name: user?.name || "Student",
      subject: subject.trim(),
      weak_topics: weak.length ? weak.slice(0, 5).join(", ") : "none yet",
    }));
    box.current.appendChild(el);
    setStarted(true);
  }

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold">AI Mock Interview</h1>
        <p className="text-sm text-slate-500">A spoken viva with an AI interviewer. It asks 5 questions, focusing on your weak topics, then gives you a score and feedback.</p>
      </div>
      <Card title="1. Choose the subject and language">
        <div className="space-y-3 text-sm">
          <div className="grid grid-cols-3 gap-3">
            <div className="col-span-2">
              <input list="cm-subjects" value={subject} onChange={(e) => setSubject(e.target.value)} placeholder="e.g. DBMS" className="w-full rounded-lg border border-slate-300 px-3 py-2" />
              <datalist id="cm-subjects">{subjects.map((s) => <option key={s} value={s} />)}</datalist>
            </div>
            <select value={lang} onChange={(e) => setLang(e.target.value as Lang)} className="rounded-lg border border-slate-300 px-3 py-2" aria-label="Interview language">
              {LANGS.map((l) => <option key={l.value} value={l.value}>{l.label}</option>)}
            </select>
          </div>
          <p className="text-slate-600">
            <span className="font-medium">Your weak topics:</span>{" "}
            {weak.length ? weak.slice(0, 5).join(", ") : "none yet (take a quiz first for a more personal interview)"}
          </p>
          <div className="flex gap-2 rounded-lg bg-slate-100 p-1 text-xs font-medium">
            <button onClick={() => { backToPremium(); }} className={`flex-1 rounded-md py-1.5 ${mode === "premium" ? "bg-white shadow-sm" : "text-slate-500"}`}>Premium voice (ElevenLabs)</button>
            <button onClick={() => { setMode("free"); setStarted(false); }} className={`flex-1 rounded-md py-1.5 ${mode === "free" ? "bg-white shadow-sm" : "text-slate-500"}`}>Free voice mode</button>
          </div>
          <p className="text-xs text-slate-500">Allow microphone access when your browser asks. Use headphones in a noisy room.</p>
          {error && <p className="text-red-600">{error}</p>}
          <button onClick={start} className="w-full rounded-lg bg-indigo-600 py-2 font-semibold text-white hover:bg-indigo-700">
            {started ? "Restart with these settings" : "Prepare interview"}
          </button>
        </div>
      </Card>
      <Card title="2. Talk to the interviewer">
        {info && <p className="mb-3 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">{info}</p>}
        {!started && <p className="text-sm text-slate-500">Prepare the interview first.</p>}
        {started && mode === "premium" && (
          <div className="space-y-2 text-sm text-slate-600">
            <p>Click <span className="font-semibold">Start interview</span> at the bottom right of the screen and speak your answers. The interviewer ends with your score and topics to revise.</p>
            <button onClick={() => switchToFree("Switched to free voice mode.")} className="text-xs font-medium text-indigo-600 underline">
              Voice not starting or out of free minutes? Switch to free voice mode
            </button>
          </div>
        )}
        <div ref={box} className={mode === "premium" ? "" : "hidden"} />
        {started && mode === "free" && (
          <FreeInterview subject={subject.trim()} weak={weak.slice(0, 5).join(", ")} lang={lang} onExit={backToPremium} />
        )}
      </Card>
    </div>
  );
}
