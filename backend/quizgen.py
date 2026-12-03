"""Question generation for ClassMind.

1. If LLM_API_KEY is set (Google Gemini), or OLLAMA_MODEL (local AI), the LLM writes MCQs from the notes.
2. Otherwise questions are generated from the notes themselves: key terms are
   found in the text and turned into fill-in-the-blank MCQs, with the other key
   terms as distractors. No made-up content: every question comes from the notes.
3. With no notes, a small built-in bank is used for DBMS / AI / ADA topics.
"""
import json
import os
import random
import re
import time
from collections import Counter
from typing import List, Optional

import httpx

STOP = set(
    """a an the and or but if then else when while of to in on at by for with from into onto over under
    is are was were be been being am do does did done has have had having can could shall should will would may might must
    this that these those it its they them their there here what which who whom whose why how where
    not no nor only own same so than too very just also such each every any all both few more most other some
    about above after again against before below between during through until up down out off once further
    used use using uses called known example examples eg ie etc one two three first second new may also within
    i me my we our you your he him his she her as per via""".split()
)

BANK = {
    "dbms": [
        ("Normalization", "Which normal form removes partial dependency?", ["1NF", "2NF", "3NF", "BCNF"], 1),
        ("Normalization", "A table in 3NF has no ...", ["Transitive dependency", "Primary key", "Foreign key", "Index"], 0),
        ("SQL", "Which clause filters grouped rows?", ["WHERE", "GROUP BY", "HAVING", "ORDER BY"], 2),
        ("SQL", "Which join returns all rows from the left table?", ["INNER", "LEFT", "CROSS", "SELF"], 1),
        ("Transactions", "What does the 'I' in ACID stand for?", ["Integrity", "Isolation", "Indexing", "Inheritance"], 1),
        ("Transactions", "Which command undoes a transaction?", ["COMMIT", "SAVEPOINT", "ROLLBACK", "GRANT"], 2),
        ("ER Model", "A weak entity set is identified using its ...", ["Own key only", "Owner entity's key", "Foreign table", "Index"], 1),
        ("ER Model", "In an ER diagram, a diamond represents a ...", ["Entity", "Attribute", "Relationship", "Key"], 2),
    ],
    "ai": [
        ("Search", "Which search uses a queue (FIFO)?", ["DFS", "BFS", "A*", "Hill climbing"], 1),
        ("Search", "A* is optimal when the heuristic is ...", ["Admissible", "Random", "Negative", "Zero only"], 0),
        ("Agents", "An agent that acts only on the current percept is a ...", ["Model-based agent", "Simple reflex agent", "Goal-based agent", "Utility agent"], 1),
        ("Logic", "Modus ponens: from P and P -> Q we infer ...", ["P", "not Q", "Q", "not P"], 2),
        ("Games", "Alpha-beta pruning improves ...", ["Minimax", "BFS", "Backprop", "K-means"], 0),
        ("Agents", "PEAS stands for Performance, Environment, Actuators and ...", ["Search", "Sensors", "States", "Steps"], 1),
    ],
    "ada": [
        ("Complexity", "Time complexity of binary search is ...", ["O(n)", "O(log n)", "O(n log n)", "O(1)"], 1),
        ("Sorting", "Merge sort's worst-case time complexity is ...", ["O(n^2)", "O(n)", "O(n log n)", "O(log n)"], 2),
        ("Greedy", "Kruskal's algorithm finds a ...", ["Shortest path", "Minimum spanning tree", "Max flow", "Topological order"], 1),
        ("Dynamic programming", "0/1 knapsack is usually solved with ...", ["Greedy", "Dynamic programming", "BFS", "Hashing"], 1),
        ("Graphs", "Dijkstra's algorithm fails with ...", ["Negative edge weights", "Cycles", "Dense graphs", "Undirected graphs"], 0),
        ("Complexity", "Which notation gives an upper bound?", ["Big-O", "Big-Omega", "Theta", "Little-omega"], 0),
    ],
}


class NotEnoughMaterial(Exception):
    pass


def _bank_for(subject: str):
    s = subject.lower()
    words = set(re.findall(r"[a-z]+", s))
    if {"dbms", "database", "sql"} & words or "database" in s:
        return BANK["dbms"]
    if {"ada", "algorithm", "algorithms"} & words:
        return BANK["ada"]
    if {"ai"} & words or "artificial intelligence" in s:
        return BANK["ai"]
    return None


def _shuffle_options(answer: str, distractors: List[str]):
    opts = [answer] + distractors[:3]
    random.shuffle(opts)
    return opts, opts.index(answer)


def _from_bank(bank, n):
    out = []
    for i, (t, q, o, a) in enumerate(random.sample(bank, min(n, len(bank)))):
        opts, idx = _shuffle_options(o[a], [x for j, x in enumerate(o) if j != a])
        out.append({"id": f"q{i + 1}", "topic": t, "text": q, "options": opts, "answer_index": idx})
    return out


def _sections(text: str):
    """Split notes into (heading, body) using short heading-like lines."""
    sections, heading, buf = [], "General", []
    for raw in text.splitlines():
        line = raw.strip()
        if not line:
            continue
        is_heading = (
            len(line) <= 60
            and not line.endswith((".", ",", ";"))
            and len(line.split()) <= 7
            and (line.endswith(":") or line[:1].isupper() or line.startswith("#"))
            and not re.search(r"[.?!]\s", line)
        )
        if is_heading and buf:
            sections.append((heading, " ".join(buf)))
            buf = []
        if is_heading:
            heading = line.strip("#: ").strip() or heading
        else:
            buf.append(line)
    if buf:
        sections.append((heading, " ".join(buf)))
    return sections


STOP |= {"figure", "figures", "diagram", "shows"}


def _verbish(w: str) -> bool:
    return w.islower() and (w.endswith(("ed", "ing", "ly", "ize", "izes", "ise")) or (w.endswith("es") and not w.endswith(("ies", "ses"))))


def _key_terms(text: str):
    text = strip_images(text)
    words = re.findall(r"[A-Za-z][A-Za-z0-9\-+]{2,}", text)
    counts = Counter(w for w in words if w.lower() not in STOP and not _verbish(w))
    scored = {}
    for w, c in counts.items():
        score = c + (2 if w.isupper() and len(w) >= 2 else 0) + (1 if w[0].isupper() else 0) + min(len(w), 12) / 6
        key = w.lower()
        if key not in scored or score > scored[key][1]:
            scored[key] = (w, score)
    return [w for w, _ in sorted(scored.values(), key=lambda x: -x[1])]


def _from_notes(text: str, n: int):
    sections = _sections(text)
    terms = _key_terms(text)
    if len(terms) < 4:
        raise NotEnoughMaterial("The notes are too short. Add at least a few paragraphs.")
    rank = {t.lower(): i for i, t in enumerate(terms[:80])}
    candidates = []
    for heading, body in sections:
        for sent in re.split(r"(?<=[.?!])\s+", body):
            sent = sent.strip()
            if not (40 <= len(sent) <= 260):
                continue
            words = re.findall(r"[A-Za-z][A-Za-z0-9\-+]{2,}", sent)
            hits = [w for w in words if w.lower() in rank]
            if not hits:
                continue
            answer = min(hits, key=lambda w: (rank[w.lower()], -len(w)))
            candidates.append((heading, sent, answer))
    if not candidates:
        raise NotEnoughMaterial("Could not find complete sentences in the notes. Paste full sentences, not just keywords.")
    random.shuffle(candidates)
    figs = [c for c in candidates if "[Figure " in c[1]][: max(1, n // 3)]
    candidates = figs + [c for c in candidates if c not in figs]
    out, used = [], set()
    for heading, sent, answer in candidates:
        if answer.lower() in used:
            continue
        cnt = Counter(w.lower() for w in re.findall(r"[A-Za-z][A-Za-z0-9\-+]{2,}", text))
        pool = [t for t in terms[:60] if t.lower() != answer.lower() and t.lower() not in sent.lower()
                and (t[0].isupper() or t.isupper() or cnt[t.lower()] >= 2)]
        if len(pool) < 3:
            continue
        stem = lambda w: w.lower().rstrip("s")
        seen, uniq = {stem(answer)}, []
        for t in pool:
            if stem(t) not in seen:
                seen.add(stem(t))
                uniq.append(t)
        pool = uniq
        if len(pool) < 3:
            continue
        pool.sort(key=lambda t: abs(len(t) - len(answer)))
        distractors = random.sample(pool[:10], 3) if len(pool) >= 10 else pool[:3]
        blanked = re.sub(r"\b" + re.escape(answer) + r"\b", "_____", sent, count=1)
        opts, idx = _shuffle_options(answer, distractors)
        out.append({"id": f"q{len(out) + 1}", "topic": heading[:40], "text": "Fill in the blank: " + blanked, "options": opts, "answer_index": idx})
        used.add(answer.lower())
        if len(out) >= n:
            break
    if len(out) < 2:
        raise NotEnoughMaterial("The notes need more content to build a quiz (at least a few full paragraphs).")
    return out


LANGS = {"en": "English", "kn": "Kannada", "hi": "Hindi"}


def llm_enabled() -> bool:
    return bool(os.getenv("LLM_API_KEY") or os.getenv("OLLAMA_MODEL"))


def ollama(prompt: str, json_mode: bool = False, timeout: int = 180) -> Optional[str]:
    """Local AI through Ollama (runs on this computer, no key, no internet). Used when Gemini fails or is not set."""
    model = os.getenv("OLLAMA_MODEL")
    if not model:
        return None
    url = os.getenv("OLLAMA_URL", "http://localhost:11434").rstrip("/")
    body = {"model": model, "prompt": prompt, "stream": False, "options": {"temperature": 0.3}}
    if json_mode:
        body["format"] = "json"
    try:
        # thinking models (qwen3.x etc.): skip the long "thinking" step for speed; older models don't accept it
        r = httpx.post(f"{url}/api/generate", json={**body, "think": False}, timeout=timeout)
        if r.status_code == 400 and "think" in r.text.lower():
            r = httpx.post(f"{url}/api/generate", json=body, timeout=timeout)
        if r.status_code != 200:
            print(f"[ollama] {model} -> HTTP {r.status_code}: {r.text[:200]}", flush=True)
            return None
        return r.json().get("response") or None
    except Exception as e:
        print(f"[ollama] {model} failed: {e}", flush=True)
        return None


def llm(prompt: str, json_mode: bool = False) -> Optional[str]:
    """Gemini (Flash, then Flash-Lite) first; local Ollama if Gemini is not set or fails."""
    return gemini(prompt, json_mode=json_mode) or ollama(prompt, json_mode=json_mode)


_GEMINI_PAUSED_UNTIL = 0.0
GEMINI_COOLDOWN = int(os.getenv("GEMINI_COOLDOWN", "120"))


def gemini(prompt: str, json_mode: bool = False, timeout: int = 45) -> Optional[str]:
    """Call Google Gemini. Tries LLM_MODEL first, then a lighter Flash model if that one is slow or unavailable.
    Uses a low "thinking" level so answers come back fast. Returns None on failure so callers fall back safely."""
    global _GEMINI_PAUSED_UNTIL
    key = os.getenv("LLM_API_KEY")
    if not key or time.time() < _GEMINI_PAUSED_UNTIL:
        return None  # not set, or overloaded a moment ago: go straight to the next option
    busy = 0
    base = {"responseMimeType": "application/json"} if json_mode else {}
    models = [os.getenv("LLM_MODEL") or "gemini-flash-latest", "gemini-flash-lite-latest"]
    for model in dict.fromkeys(models):
        for cfg in ({**base, "thinkingConfig": {"thinkingLevel": "low"}}, base):
            try:
                r = httpx.post(
                    f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent",
                    headers={"x-goog-api-key": key},
                    json={"contents": [{"parts": [{"text": prompt}]}], "generationConfig": cfg},
                    timeout=timeout,
                )
            except Exception as e:
                print(f"[gemini] {model} failed: {e}", flush=True)
                break  # slow/unreachable: try the next model
            if r.status_code == 400 and "thinkingConfig" in cfg:
                continue  # this model does not take a thinking level: retry without it
            if r.status_code != 200:
                if r.status_code in (429, 503):
                    busy += 1
                    print(f"[gemini] {model} busy (HTTP {r.status_code})", flush=True)
                else:
                    print(f"[gemini] {model} -> HTTP {r.status_code}: {r.text[:200]}", flush=True)
                break
            try:
                parts = r.json()["candidates"][0]["content"]["parts"]
                return "".join(p.get("text", "") for p in parts if not p.get("thought"))
            except Exception as e:
                print(f"[gemini] {model} bad response: {e}", flush=True)
                break
    if busy == len(dict.fromkeys(models)):
        _GEMINI_PAUSED_UNTIL = time.time() + GEMINI_COOLDOWN
        print(f"[gemini] overloaded - using the next AI for {GEMINI_COOLDOWN}s", flush=True)
    return None


def _from_llm(subject: str, text: Optional[str], n: int, lang: str = "en"):
    """Google Gemini. Returns None on any failure so callers fall back safely."""
    source = f"Use ONLY these study notes:\n{text[:12000]}" if text else f"Subject: {subject}"
    prompt = (
        f"Write {n} multiple-choice exam questions for engineering students. {source}\n"
        f"Write the questions and options in {LANGS.get(lang, 'English')}; keep technical terms in English where natural. "
        "Give each question a short topic name. "
        'Return JSON only: [{"topic": str, "text": str, "options": [4 strings], "answer_index": 0-3}]'
    )
    if text and "[Figure " in text:
        prompt += ("\nLines starting with [Figure N] describe diagrams/pictures that the student will SEE next to the question. "
                   "Make about one third of the questions about these figures. For such a question add \"figure\": N, "
                   "and write the question so it refers to 'the figure' (e.g. 'In the figure, which ...') without giving the answer away.")
        prompt = prompt.replace('"answer_index": 0-3}]', '"answer_index": 0-3, "figure": N or null}]')
    raw = llm(prompt, json_mode=True)
    if not raw:
        return None
    try:
        items = json.loads(raw)
        if isinstance(items, dict):  # local models often wrap the list: {"questions": [...]}
            items = next((v for v in items.values() if isinstance(v, list)), [items] if "options" in items else [])
        out = []
        for i, it in enumerate(items[:n]):
            opts = [str(o) for o in it["options"]][:4]
            idx = int(it["answer_index"])
            if len(opts) == 4 and 0 <= idx < 4 and it.get("text"):
                q = {"id": f"q{i + 1}", "topic": str(it.get("topic") or subject)[:40], "text": str(it["text"]), "options": opts, "answer_index": idx}
                if isinstance(it.get("figure"), (int, str)) and str(it.get("figure")).isdigit():
                    q["figure"] = int(it["figure"])
                out.append(q)
        return out or None
    except Exception:
        return None


def generate(subject: str, text: Optional[str], n: int = 6, lang: str = "en"):
    n = max(2, min(n, 15))
    text, figmap = prepare_figures(text or "")
    text = text.strip()
    if lang != "en" and not llm_enabled():
        raise NotEnoughMaterial("Kannada and Hindi quizzes need the AI (set LLM_API_KEY on the server). Choose English for now.")
    llm = _from_llm(subject, text or None, n, lang)
    if lang != "en" and not llm:
        raise NotEnoughMaterial("The AI could not create the quiz right now. Try again or choose English.")
    if llm:
        return attach_figures(llm, figmap), "ai"
    if text:
        return attach_figures(_from_notes(text, n), figmap), "notes"
    bank = _bank_for(subject)
    if bank:
        return _from_bank(bank, n), "bank"
    raise NotEnoughMaterial(
        f"No notes were given for '{subject}'. Upload or paste notes so questions can be generated from them."
    )


# ---------------- Images: read diagrams, scanned pages and photos ----------------
IMG_MARK = re.compile(r"\[\[img:[0-9a-f]{6,32}\]\]")


def strip_images(text: str) -> str:
    """Remove picture markers (keep the AI's figure descriptions, which are normal text)."""
    return IMG_MARK.sub(" ", text or "")


def vision(prompt: str, images: list, json_mode: bool = False, timeout: int = 90) -> Optional[str]:
    """Send text + images [(mime, bytes)] to Gemini; local Ollama (vision models) as a backup."""
    import base64
    global _GEMINI_PAUSED_UNTIL
    key = os.getenv("LLM_API_KEY")
    if key and time.time() >= _GEMINI_PAUSED_UNTIL:
        parts = [{"text": prompt}] + [{"inline_data": {"mime_type": m, "data": base64.b64encode(b).decode()}} for m, b in images]
        cfg = {"responseMimeType": "application/json"} if json_mode else {}
        busy = 0
        models = list(dict.fromkeys([os.getenv("LLM_MODEL") or "gemini-flash-latest", "gemini-flash-lite-latest"]))
        for model in models:
            try:
                r = httpx.post(f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent",
                               headers={"x-goog-api-key": key},
                               json={"contents": [{"parts": parts}], "generationConfig": cfg}, timeout=timeout)
            except Exception as e:
                print(f"[gemini-vision] {model} failed: {e}", flush=True)
                continue
            if r.status_code == 200:
                try:
                    return "".join(p.get("text", "") for p in r.json()["candidates"][0]["content"]["parts"] if not p.get("thought"))
                except Exception:
                    continue
            if r.status_code in (429, 503):
                busy += 1
            print(f"[gemini-vision] {model} -> HTTP {r.status_code}", flush=True)
        if busy == len(models):
            _GEMINI_PAUSED_UNTIL = time.time() + GEMINI_COOLDOWN
    model = os.getenv("OLLAMA_VISION_MODEL") or os.getenv("OLLAMA_MODEL")
    if model:
        url = os.getenv("OLLAMA_URL", "http://localhost:11434").rstrip("/")
        body = {"model": model, "prompt": prompt, "stream": False, "think": False,
                "images": [base64.b64encode(b).decode() for _, b in images]}
        if json_mode:
            body["format"] = "json"
        try:
            r = httpx.post(f"{url}/api/generate", json=body, timeout=240)
            if r.status_code == 200:
                return r.json().get("response") or None
            print(f"[ollama-vision] {model} -> HTTP {r.status_code}: {r.text[:150]}", flush=True)
        except Exception as e:
            print(f"[ollama-vision] {model} failed: {e}", flush=True)
    return None


FIG_LINE = re.compile(r"\[\[img:([0-9a-f]{6,32})\]\][ \t]*(?:Figure:[ \t]*([^\n]*))?")


def prepare_figures(text: str):
    """[[img:id]] Figure: desc  ->  [Figure N] desc  (so the AI can write questions about figure N). Returns (text, {N: id})."""
    figmap = {}

    def rep(m):
        if not (m.group(2) or "").strip():
            return " "
        k = len(figmap) + 1
        figmap[k] = m.group(1)
        sents = [x.strip() for x in re.split(r"(?<=[.?!])\s+", m.group(2).strip()) if x.strip()]
        return " ".join(f"[Figure {k}] {x}" for x in sents)
    return FIG_LINE.sub(rep, text or ""), figmap


def attach_figures(questions: list, figmap: dict) -> list:
    """Questions about a figure get its picture (shown above the question in the quiz)."""
    for q in questions:
        k = q.pop("figure", None)
        m = re.search(r"\[Figure (\d+)\]\s*", q["text"])
        if m:
            k = k or int(m.group(1))
            q["text"] = (q["text"][:m.start()] + q["text"][m.end():]).replace("Fill in the blank: ", "Look at the figure. Fill in the blank: ", 1)
        if k in figmap:
            q["image"] = figmap[k]
        q["text"] = re.sub(r"\s*\[Figure \d+\]", "", q["text"]).strip()
    return questions


def describe_figures(images: list) -> list:
    """One or two sentences per figure (diagram, table, chart) so quizzes and the companion can use them."""
    out = [""] * len(images)
    for start in range(0, len(images), 6):
        batch = images[start:start + 6]
        raw = vision(
            f"These are {len(batch)} figures from a student's study notes, in order. Read EACH figure completely and write it out "
            "as study notes in plain sentences (up to 8): what kind of figure it is; ALL text and labels in it exactly as written; "
            "every box, arrow and connection (what connects to what, and the label on the line); steps of a flowchart in order; "
            "rows and values of a table; axes, units and trends of a chart; formulas exactly. Do not invent anything not visible. "
            "If a figure is only a logo or decoration, write an empty string. "
            'Return JSON only: {"figures": [string, ...]} with exactly one string per figure.',
            batch, json_mode=True)
        try:
            items = json.loads(raw)["figures"] if raw else []
        except Exception:
            items = []
        for i, d in enumerate(items[:len(batch)]):
            out[start + i] = str(d).strip()
    return out


def read_pages(images: list) -> str:
    """OCR: turn photos / scanned pages (printed or handwritten) into clean notes text."""
    texts = []
    for start in range(0, len(images), 4):
        t = vision(
            "These are photos or scans of study notes (printed or handwritten). Write out ALL the text exactly, in reading order, "
            "keeping headings on their own lines. For diagrams, write one line starting with 'Figure:' that explains it. "
            "Return only the notes text.", images[start:start + 4])
        if t:
            texts.append(t.strip())
    return "\n\n".join(texts)


# ---------------- Study Companion ----------------
def _chunks(text: str, size: int = 3):
    out = []
    for heading, body in _sections(text):
        sents = [x.strip() for x in re.split(r"(?<=[.?!])\s+", body) if x.strip()]
        for i in range(0, len(sents), size):
            out.append((heading, " ".join(sents[i:i + size])))
    return out


def _tokens(s: str):
    return [w for w in re.findall(r"[a-z0-9]+", strip_images(s).lower()) if w not in STOP and len(w) > 1]


def retrieve(question: str, docs: List[dict], k: int = 3):
    """docs: [{title, text}] -> top passages by term overlap (BM25-like)."""
    import math
    passages = []
    for d in docs:
        for heading, body in _chunks(d["text"]):
            passages.append({"source": d["title"], "heading": heading, "text": body, "tokens": _tokens(heading + " " + body)})
    if not passages:
        return []
    q = set(_tokens(question))
    df = Counter(t for p in passages for t in set(p["tokens"]))
    N = len(passages)
    avg = sum(len(p["tokens"]) for p in passages) / N or 1
    for p in passages:
        tf = Counter(p["tokens"])
        L = len(p["tokens"]) or 1
        p["score"] = sum(
            math.log(1 + (N - df[t] + 0.5) / (df[t] + 0.5)) * tf[t] * 2.2 / (tf[t] + 1.2 * (0.25 + 0.75 * L / avg))
            for t in q if t in tf
        )
    best = sorted([p for p in passages if p["score"] > 0], key=lambda p: -p["score"])[:k]
    return [{"source": p["source"], "heading": p["heading"], "text": p["text"]} for p in best]


def answer(question: str, passages: List[dict], lang: str = "en"):
    if not passages:
        return None, "none"
    if llm_enabled():
        ctx = "\n\n".join(f"[{i + 1}] ({p['source']} / {p['heading']}) {p['text']}" for i, p in enumerate(passages))
        out = llm(
            f"You are a study companion for an engineering student. Answer the question using ONLY the notes below. "
            f"If the notes do not contain the answer, say so. Answer in {LANGS.get(lang, 'English')}, in 2-5 sentences, "
            f"and cite note numbers like [1].\n\nNotes:\n{ctx}\n\nQuestion: {question}"
        )
        if out:
            return out.strip(), "ai"
    return None, "notes"


# ---------------- Courses: split a subject into 4 parts ----------------
def _balanced_groups(units: list, n: int) -> list:
    """Cut the ordered units into n groups whose sizes are as even as possible (dynamic programming)."""
    sizes = [len(b) for _, b in units]
    m = len(units)
    if m <= n:
        return [[u] for u in units]
    pre = [0]
    for x in sizes:
        pre.append(pre[-1] + x)
    target = pre[-1] / n
    INF = float("inf")
    cost = [[INF] * (m + 1) for _ in range(n + 1)]
    cut = [[0] * (m + 1) for _ in range(n + 1)]
    cost[0][0] = 0.0
    for k in range(1, n + 1):
        for j in range(k, m - (n - k) + 1):
            for i in range(k - 1, j):
                if cost[k - 1][i] == INF:
                    continue
                c = cost[k - 1][i] + (pre[j] - pre[i] - target) ** 2
                if c < cost[k][j]:
                    cost[k][j], cut[k][j] = c, i
    groups, j = [], m
    for k in range(n, 0, -1):
        i = cut[k][j]
        groups.append(units[i:j])
        j = i
    return groups[::-1]


def split_parts(text: str, n: int = 4):
    """Split notes into n parts of similar size, keeping sections/paragraphs together.
    Returns [{title, text, key_terms}]."""
    secs = [(h, b) for h, b in _sections(text) if b.strip()]
    # unit = one section, or one paragraph-sized group of sentences for long sections
    units = []
    for h, b in secs:
        sents = [s.strip() for s in re.split(r"(?<=[.?!])\s+", b) if s.strip()]
        if len(b) > 1600 and len(sents) > 8:
            step = max(4, len(sents) // max(2, round(len(b) / 1200)))
            for i in range(0, len(sents), step):
                units.append((h, " ".join(sents[i:i + step])))
        else:
            units.append((h, b))
    if len(units) < n:  # too few blocks: split by sentences
        pairs = [(h, s.strip()) for h, b in units for s in re.split(r"(?<=[.?!])\s+", b) if s.strip()]
        if len(pairs) < n * 2:
            raise NotEnoughMaterial("The PDF needs more content to make 4 parts (at least a few pages of text).")
        k = len(pairs) / n
        units = []
        for i in range(n):
            chunk = pairs[round(i * k):round((i + 1) * k)]
            # keep each sentence's own heading, so titles stay accurate
            by_head = {}
            for h, sent in chunk:
                by_head.setdefault(h, []).append(sent)
            for h, ss in by_head.items():
                units.append((h, " ".join(ss)))
        # one unit per group boundary: rebuild as exactly n groups below via markers
        units = [(h, b) for h, b in units]
        _force_groups = [len({h for h, _ in pairs[round(i * k):round((i + 1) * k)]}) for i in range(n)]
    else:
        _force_groups = None
    total = sum(len(b) for _, b in units)
    target = total / n
    parts, cur, size = [], [], 0
    if _force_groups:
        i = 0
        for g in _force_groups:
            parts.append(units[i:i + g]); i += g
        units = []
    if units:
        parts = _balanced_groups(units, n)
    out = []
    for i, group in enumerate(parts[:n]):
        heads = []
        for h, _ in group:
            if h not in heads and h != "General":
                heads.append(h)
        body = "\n\n".join((f"{h}\n" if h != "General" else "") + b for h, b in group)
        terms = _key_terms(" ".join(b for _, b in group))[:6]
        title = " & ".join(heads[:2]) if heads else ", ".join(terms[:2]).title() or f"Part {i + 1}"
        if any(o["title"] == title for o in out) or any(o["title"].startswith(title + " (") for o in out):
            extra = next((t for t in terms if t.lower() not in title.lower()), "")
            title = f"{title} ({extra})" if extra else f"{title} (cont.)"
        out.append({"title": title[:70], "text": body, "key_terms": terms})
    return out


def part_questions(part_label: str, text: str, n: int, lang: str = "en", subject: str = ""):
    """Questions for one part; every question's topic is the part label (so results map to parts)."""
    try:
        qs, source = generate(subject or part_label, text, n, lang)
    except NotEnoughMaterial:
        return [], "none"
    for i, q in enumerate(qs):
        q["topic"] = part_label
        q["id"] = f"q{i + 1}"
    return qs, source
