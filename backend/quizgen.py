"""
quizgen.py - everything ClassMind does with text, pictures and AI.

What is in this file (top to bottom):

  1. Text helpers       - split notes into sections, find the key terms.
  2. Notes generator    - makes fill-in-the-blank questions from the notes, without any AI.
  3. AI providers       - Gemini, a second cloud AI (e.g. NVIDIA Nemotron) and local Ollama,
                          tried one after the other by llm().
  4. Quiz generation    - generate(): the AI writes the quiz; if no AI answers, the notes generator does.
  5. Pictures           - read diagrams and scanned pages, and link figures to questions.
  6. Study Companion    - BM25 search over the notes + an answer grounded in them.
  7. Courses            - split notes into balanced parts (dynamic programming).

Every question is built from the notes the user gave. Nothing is made up.
"""
import base64
import json
import os
import random
import re
import time
from collections import Counter
from concurrent.futures import FIRST_COMPLETED, ThreadPoolExecutor, wait
from typing import List, Optional

import httpx


class NotEnoughMaterial(Exception):
    """The notes are too short (or missing) to build what was asked."""


# Languages the app supports, by code.
LANGS = {"en": "English", "kn": "Kannada", "hi": "Hindi"}

# Common words that are never key terms or search words.
STOP_WORDS = set(
    """a an the and or but if then else when while of to in on at by for with from into onto over under
    is are was were be been being am do does did done has have had having can could shall should will would may might must
    this that these those it its they them their there here what which who whom whose why how where
    not no nor only own same so than too very just also such each every any all both few more most other some
    about above after again against before below between during through until up down out off once further
    used use using uses called known example examples eg ie etc one two three first second new may also within
    i me my we our you your he him his she her as per via
    figure figures diagram shows""".split()
)

WORD = re.compile(r"[A-Za-z][A-Za-z0-9\-+]{2,}")     # a word of 3+ characters (keeps terms like B+ and 3NF-style names)
SENTENCE_END = re.compile(r"(?<=[.?!])\s+")          # split points between sentences


def split_sentences(text: str) -> List[str]:
    return [s.strip() for s in SENTENCE_END.split(text) if s.strip()]


# =====================================================================
# 1. Text helpers
# =====================================================================

# ---- page headers, footers and page numbers ----------------------------------
# PDFs repeat the same lines on every page ("Artificial Intelligence [BAD402]",
# "Ms. X, Assistant Professor, Dept of AI&ML", "1", "Page 3 of 40"). They are not
# study material, so they are removed before any quiz, course or viva uses the notes.

PAGE_NUMBER = re.compile(
    r"^\s*(?:page\s*)?[-–(\[]?\s*\d{1,4}\s*[-–)\]]?\s*(?:(?:of|/)\s*\d{1,4})?\s*"
    r"(?:\|\s*p\s*a\s*g\s*e)?\s*$", re.I)


def _line_key(line: str) -> str:
    """Compare lines ignoring case, spacing and numbers (so 'Page 3' and 'Page 4' match)."""
    return re.sub(r"\s+", " ", re.sub(r"\d+", "#", line.lower())).strip()


def _could_be_furniture(line: str) -> bool:
    """Headers and footers are short and are not sentences."""
    text = line.strip()
    return (0 < len(text) <= 120 and len(text.split()) <= 14 and "[[img:" not in text
            and not text.endswith((".", "?", ":")))


def _is_heading_line(line: str) -> bool:
    """'Module 4', 'Unit 2: Search' repeated on every page: keep it once, it is a real heading."""
    return bool(re.match(r"^\s*(?:unit|chapter|module|lesson|part)\s+[0-9ivx]+\b", line, re.I))


def strip_page_furniture(pages: List[str]) -> List[str]:
    """Remove lines that sit at the top or bottom of many pages (headers / footers) and page numbers.
    `pages` is the text of each PDF page."""
    if len(pages) < 3:
        return [_drop_page_numbers(p) for p in pages]
    edge_counts = Counter()
    for page in pages:
        lines = [l for l in page.splitlines() if l.strip()]
        edges = set(_line_key(l) for l in lines[:4] + lines[-4:] if _could_be_furniture(l))
        edge_counts.update(k for k in edges if k and k != "#")
    repeated = {k for k, c in edge_counts.items() if c >= max(2, len(pages) * 0.3)}
    cleaned, headings_kept = [], set()
    for page in pages:
        lines = page.splitlines()
        filled = [i for i, l in enumerate(lines) if l.strip()]
        edge_rows = set(filled[:5] + filled[-5:])
        keep = []
        for i, line in enumerate(lines):
            key = _line_key(line)
            if i in edge_rows and PAGE_NUMBER.match(line):
                continue
            if i in edge_rows and key in repeated:
                if _is_heading_line(line) and line.strip().lower() not in headings_kept:
                    headings_kept.add(line.strip().lower())   # first 'Module 4' stays as a heading
                    keep.append(line)
                continue
            keep.append(line)
        cleaned.append("\n".join(keep))
    return cleaned


def _drop_page_numbers(page: str) -> str:
    lines = page.splitlines()
    filled = [i for i, l in enumerate(lines) if l.strip()]
    edges = set(filled[:2] + filled[-2:])
    return "\n".join(l for i, l in enumerate(lines) if not (i in edges and PAGE_NUMBER.match(l)))


def clean_notes(text: str) -> str:
    """Same idea for notes that are already one block of text (pasted notes, older uploads):
    a short line that repeats 3+ times and is not a sentence is a header/footer, and a lone
    number or 'Page N' next to one of them is a page number."""
    if not text:
        return text or ""
    lines = text.splitlines()
    counts = Counter(_line_key(l) for l in lines if l.strip())

    def is_furniture(line: str) -> bool:
        key = _line_key(line)
        return counts[key] >= 3 and len(line.split()) >= 2 and _could_be_furniture(line) and key != "#"

    drop, headings_kept = set(), set()
    for i, line in enumerate(lines):
        if line.strip() and is_furniture(line):
            if _is_heading_line(line) and line.strip().lower() not in headings_kept:
                headings_kept.add(line.strip().lower())
                continue
            drop.add(i)
    for i, l in enumerate(lines):
        if l.strip() and re.match(r"^\s*page\s*\d+", l, re.I) and PAGE_NUMBER.match(l):
            drop.add(i)
    # lone numbers right next to a removed header/footer are page numbers
    for i in sorted(drop):
        for j in (i - 2, i - 1, i + 1, i + 2):
            if 0 <= j < len(lines) and j not in drop and re.fullmatch(r"\s*\d{1,4}\s*", lines[j]):
                drop.add(j)
    if not drop:
        return text
    return re.sub(r"\n{3,}", "\n\n", "\n".join(l for i, l in enumerate(lines) if i not in drop))


# "1.", "2.3", "3)", "Unit 2", "Chapter 4", "Module 1" at the start of a heading
NUMBERING = re.compile(r"^(?:\d+(?:\.\d+)*[.)]?|(?:unit|chapter|module|lesson|part)\s+[0-9ivx]+)[\s:.\-]+", re.I)


def _looks_like_heading(line: str) -> bool:
    """A short line without sentence punctuation, e.g. 'Normalization', 'ER Model:' or '2.3 SQL Joins'."""
    numbered = bool(NUMBERING.match(line))
    rest = NUMBERING.sub("", line).strip() if numbered else line
    return (
        0 < len(rest) <= 60
        and not line.endswith((".", ",", ";"))
        and len(rest.split()) <= 7
        and (numbered or line.endswith(":") or line[:1].isupper() or line.startswith("#"))
        and not re.search(r"[.?!]\s", rest)
    )


def _sections(text: str):
    """Split notes into [(heading, body)]. Text before the first heading goes under 'General'."""
    sections = []
    heading = "General"
    body_lines = []
    for raw_line in text.splitlines():
        line = raw_line.strip()
        if not line:
            continue
        if _looks_like_heading(line):
            if body_lines:
                sections.append((heading, " ".join(body_lines)))
                body_lines = []
            heading = NUMBERING.sub("", line.strip("#: ")).strip(" :-") or heading
        else:
            body_lines.append(line)
    if body_lines:
        sections.append((heading, " ".join(body_lines)))
    return sections


def _looks_like_verb(word: str) -> bool:
    """Lower-case words like 'stored', 'using', 'quickly' are poor answers for a question."""
    if not word.islower():
        return False
    if word.endswith(("ed", "ing", "ly", "ize", "izes", "ise")):
        return True
    return word.endswith("es") and not word.endswith(("ies", "ses"))


PHRASE_WORD = re.compile(r"[A-Za-z0-9][A-Za-z0-9\-+]*")


def key_phrases(text: str) -> Counter:
    """Multi-word terms such as 'Normal Form', 'LEFT JOIN', 'GROUP BY' or 'candidate key'.

    A phrase is 2-3 words in a row where every word is Capitalised or an ACRONYM
    (acronyms may be short words like BY), or a lower-case pair that appears at least 3 times.
    """
    text = strip_images(text)
    phrases = Counter()
    for sentence in split_sentences(text.replace("\n", ". ")):
        words = PHRASE_WORD.findall(sentence)
        for size in (3, 2):
            for i in range(len(words) - size + 1):
                group = words[i:i + size]
                capitalised = all(
                    w[0].isalpha() and ((w.isupper() and len(w) >= 2) or (w[0].isupper() and w.lower() not in STOP_WORDS and len(w) >= 3))
                    for w in group
                )
                plain = all(w.islower() and w not in STOP_WORDS and len(w) >= 3 and not _looks_like_verb(w) for w in group)
                if capitalised or (plain and size == 2):
                    phrases[" ".join(group)] += 1
    # lower-case pairs only count when they repeat often; drop 2-word phrases that are just part of a 3-word one
    result = Counter({p: c for p, c in phrases.items() if c >= 3 or not p.islower()})
    for phrase in list(result):
        if len(phrase.split()) == 2 and any(phrase in longer and result[longer] >= result[phrase]
                                            for longer in result if len(longer.split()) == 3):
            del result[phrase]
    return result


def key_terms(text: str) -> List[str]:
    """The important words and phrases of the notes, best first.

    score = how often it appears
          + 2 if it is an acronym (BCNF, SQL)
          + 1 if it starts with a capital letter
          + up to 2 for longer words
          + 2 more for a multi-word phrase ('Normal Form', 'LEFT JOIN')
    A single word that only ever appears inside a phrase ('Normal' in 'Normal Form') is dropped.
    """
    text = strip_images(text)
    counts = Counter(w for w in WORD.findall(text) if w.lower() not in STOP_WORDS and not _looks_like_verb(w))
    phrases = key_phrases(text)
    for phrase, count in phrases.items():
        for word in phrase.split():
            if word in counts and counts[word] <= count:
                del counts[word]

    best_by_lowercase = {}   # 'sql' -> ('SQL', score); keeps the best-scoring spelling of each word
    for word, count in counts.items():
        score = count
        if word.isupper() and len(word) >= 2:
            score += 2
        if word[0].isupper():
            score += 1
        score += min(len(word), 12) / 6
        key = word.lower()
        if key not in best_by_lowercase or score > best_by_lowercase[key][1]:
            best_by_lowercase[key] = (word, score)
    for phrase, count in phrases.items():
        score = count + 2 + (1 if phrase[0].isupper() else 0) + min(len(phrase), 12) / 6
        key = phrase.lower()
        if key not in best_by_lowercase or score > best_by_lowercase[key][1]:
            best_by_lowercase[key] = (phrase, score)

    ranked = sorted(best_by_lowercase.values(), key=lambda pair: -pair[1])
    return [word for word, _ in ranked]


def tokens(text: str) -> List[str]:
    """Lower-case words used for searching and matching (stop-words removed)."""
    return [w for w in re.findall(r"[a-z0-9]+", strip_images(text).lower()) if w not in STOP_WORDS and len(w) > 1]


# =====================================================================
# 2. Notes generator (no AI): fill-in-the-blank questions
# =====================================================================

def _shuffle_options(answer: str, wrong_options: List[str]):
    """Mix the right answer with 3 wrong ones. Returns (options, index of the right answer)."""
    options = [answer] + wrong_options[:3]
    random.shuffle(options)
    return options, options.index(answer)


def _stem(word: str) -> str:
    """'tables' and 'table' count as the same option."""
    return word.lower().rstrip("s")


def _pick_wrong_options(answer: str, sentence: str, terms: List[str], term_counts: Counter) -> List[str]:
    """Three plausible wrong options: other key terms of similar length that are not in the sentence.
    A phrase answer ('Normal Form') prefers phrase options, a single word prefers single words."""
    answer_is_phrase = " " in answer
    pool = [
        t for t in terms[:60]
        if t.lower() != answer.lower()
        and t.lower() not in sentence.lower()
        and answer.lower() not in t.lower() and t.lower() not in answer.lower()
        and (t[0].isupper() or t.isupper() or term_counts[t.lower()] >= 2)
    ]
    def style(t):   # ACRONYM, Capitalised or lower-case
        return "upper" if t.isupper() else "title" if t[0].isupper() else "lower"
    if len(pool) < 3:
        return []

    # drop near-duplicates of the answer and of each other
    seen = {_stem(answer)}
    unique = []
    for t in pool:
        if _stem(t) not in seen:
            seen.add(_stem(t))
            unique.append(t)
    if len(unique) < 3:
        return []

    # options that look like the answer are more believable: same kind (phrase or word), same capitalisation, similar length
    unique.sort(key=lambda t: ((" " in t) != answer_is_phrase, style(t) != style(answer), abs(len(t) - len(answer))))
    if len(unique) >= 6:
        return random.sample(unique[:6], 3)   # a little variety among the 6 most believable
    return unique[:3]


def _term_in(term: str, sentence: str) -> Optional[str]:
    """The term as written in the sentence (any case), or None."""
    match = re.search(r"(?<![A-Za-z0-9])" + re.escape(term) + r"(?![A-Za-z0-9])", sentence, re.I)
    return match.group(0) if match else None


def _from_notes(text: str, n: int):
    """Turn sentences of the notes into fill-in-the-blank MCQs. The answer is the sentence's best key term
    (a phrase like 'Normal Form' when there is one). Each question keeps its sentence as evidence."""
    sections = _sections(text)
    terms = key_terms(text)
    if len(terms) < 4:
        raise NotEnoughMaterial("The notes are too short. Add at least a few paragraphs.")
    ranked = terms[:80]                                   # most important first

    # every usable sentence, with the term we will blank out
    candidates = []
    for heading, body in sections:
        for sentence in split_sentences(body):
            if not (40 <= len(sentence) <= 260):
                continue
            answer = next((found for found in (_term_in(t, sentence) for t in ranked) if found), None)
            if answer:
                candidates.append((heading, sentence, answer))
    if not candidates:
        raise NotEnoughMaterial("Could not find complete sentences in the notes. Paste full sentences, not just keywords.")

    random.shuffle(candidates)
    # up to a third of the questions come from figure descriptions, so pictures get tested too
    figure_candidates = [c for c in candidates if "[Figure " in c[1]][: max(1, n // 3)]
    candidates = figure_candidates + [c for c in candidates if c not in figure_candidates]

    term_counts = Counter(w.lower() for w in WORD.findall(text))
    term_counts.update({p.lower(): c for p, c in key_phrases(text).items()})
    questions = []
    used_answers = set()
    for heading, sentence, answer in candidates:
        if answer.lower() in used_answers:
            continue   # one question per term
        wrong = _pick_wrong_options(answer, sentence, terms, term_counts)
        if not wrong:
            continue
        blanked = sentence.replace(answer, "_____", 1)
        options, answer_index = _shuffle_options(answer, wrong)
        questions.append({
            "id": f"q{len(questions) + 1}",
            "topic": heading[:40],
            "text": "Fill in the blank: " + blanked,
            "options": options,
            "answer_index": answer_index,
            "explanation": "",
            "evidence": re.sub(r"\s*\[Figure \d+\]\s*", " ", sentence).strip(),
        })
        used_answers.add(answer.lower())
        if len(questions) >= n:
            break

    if len(questions) < 2:
        raise NotEnoughMaterial("The notes need more content to build a quiz (at least a few full paragraphs).")
    return questions


# =====================================================================
# 3. AI providers
#    gemini() -> cloud2() -> ollama(); each returns None on failure.
#    A provider that answers "busy" (HTTP 429/503) is skipped for COOLDOWN
#    seconds, so requests don't keep waiting on it.
# =====================================================================

COOLDOWN = int(os.getenv("GEMINI_COOLDOWN", "120"))
GEMINI_URL = "https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"

_gemini_paused_until = 0.0
_cloud2_paused_until = 0.0


def llm_enabled() -> bool:
    """Is any AI configured?"""
    return bool(os.getenv("LLM_API_KEY") or os.getenv("CLOUD2_API_KEY") or os.getenv("OLLAMA_MODEL"))


def gemini_ready() -> bool:
    """Gemini has a key and is not paused after a 'busy' answer."""
    return bool(os.getenv("LLM_API_KEY")) and time.time() >= _gemini_paused_until


def _gemini_models() -> List[str]:
    """The configured model first, then the lighter Flash-Lite (duplicates removed)."""
    return list(dict.fromkeys([os.getenv("LLM_MODEL") or "gemini-flash-latest", "gemini-flash-lite-latest"]))


def _gemini_text(response) -> str:
    """The answer text of a Gemini response, without the model's 'thought' parts."""
    parts = response.json()["candidates"][0]["content"]["parts"]
    return "".join(p.get("text", "") for p in parts if not p.get("thought"))


def gemini(prompt: str, json_mode: bool = False, timeout: int = 45) -> Optional[str]:
    """Google Gemini. Tries LLM_MODEL, then Flash-Lite, with a low thinking level for speed."""
    global _gemini_paused_until
    key = os.getenv("LLM_API_KEY")
    if not gemini_ready():
        return None

    models = _gemini_models()
    base_config = {"responseMimeType": "application/json"} if json_mode else {}
    busy_count = 0
    for model in models:
        # first with a low thinking level; models that don't support it get a second try without it
        for config in ({**base_config, "thinkingConfig": {"thinkingLevel": "low"}}, base_config):
            try:
                r = httpx.post(
                    GEMINI_URL.format(model=model),
                    headers={"x-goog-api-key": key},
                    json={"contents": [{"parts": [{"text": prompt}]}], "generationConfig": config},
                    timeout=timeout,
                )
            except Exception as e:
                print(f"[gemini] {model} failed: {e}", flush=True)
                break   # slow or unreachable: try the next model

            if r.status_code == 400 and "thinkingConfig" in config:
                continue
            if r.status_code != 200:
                if r.status_code in (429, 503):
                    busy_count += 1
                    print(f"[gemini] {model} busy (HTTP {r.status_code})", flush=True)
                else:
                    print(f"[gemini] {model} -> HTTP {r.status_code}: {r.text[:200]}", flush=True)
                break
            try:
                return _gemini_text(r)
            except Exception as e:
                print(f"[gemini] {model} bad response: {e}", flush=True)
                break

    if busy_count == len(models):
        _gemini_paused_until = time.time() + COOLDOWN
        print(f"[gemini] overloaded - using the next AI for {COOLDOWN}s", flush=True)
    return None


def cloud2(prompt: str, json_mode: bool = False, timeout: int = 120) -> Optional[str]:
    """Second cloud AI through any OpenAI-compatible API (NVIDIA Nemotron, OpenRouter, Groq ...).
    Set CLOUD2_BASE_URL, CLOUD2_API_KEY and CLOUD2_MODEL in .env."""
    global _cloud2_paused_until
    key = os.getenv("CLOUD2_API_KEY")
    model = os.getenv("CLOUD2_MODEL")
    if not key or not model or time.time() < _cloud2_paused_until:
        return None

    base_url = (os.getenv("CLOUD2_BASE_URL") or "https://integrate.api.nvidia.com/v1").rstrip("/")
    body = {"model": model, "messages": [{"role": "user", "content": prompt}], "temperature": 0.3, "max_tokens": 4096}
    if json_mode:
        body["response_format"] = {"type": "json_object"}
    body_without_json_mode = {k: v for k, v in body.items() if k != "response_format"}

    for attempt in (body, body_without_json_mode):
        try:
            r = httpx.post(f"{base_url}/chat/completions", headers={"Authorization": f"Bearer {key}"}, json=attempt, timeout=timeout)
        except Exception as e:
            print(f"[cloud2] {model} failed: {e}", flush=True)
            return None

        if r.status_code == 400 and "response_format" in attempt:
            continue   # this model doesn't support JSON mode: ask again without it
        if r.status_code in (429, 503):
            _cloud2_paused_until = time.time() + COOLDOWN
            print(f"[cloud2] {model} busy (HTTP {r.status_code}) - skipping it for {COOLDOWN}s", flush=True)
            return None
        if r.status_code != 200:
            print(f"[cloud2] {model} -> HTTP {r.status_code}: {r.text[:200]}", flush=True)
            return None

        try:
            text = r.json()["choices"][0]["message"].get("content") or ""
        except Exception as e:
            print(f"[cloud2] bad response: {e}", flush=True)
            return None
        # reasoning models wrap their thinking in <think>...</think>: keep only the answer
        text = re.sub(r"<think>.*?</think>", "", text, flags=re.S).strip()
        if json_mode and "```" in text:
            fenced = re.search(r"```(?:json)?\s*(.*?)```", text, flags=re.S)
            text = fenced.group(1).strip() if fenced else text
        return text or None
    return None


def ollama(prompt: str, json_mode: bool = False, timeout: int = 180) -> Optional[str]:
    """Local AI through Ollama: runs on this laptop, needs no key and no internet."""
    model = os.getenv("OLLAMA_MODEL")
    if not model:
        return None
    url = os.getenv("OLLAMA_URL", "http://localhost:11434").rstrip("/")
    body = {"model": model, "prompt": prompt, "stream": False, "options": {"temperature": 0.3}}
    if json_mode:
        body["format"] = "json"
    try:
        # skip the slow "thinking" step of thinking models; older models reject the option, so retry without it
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
    """Ask the AI: Gemini first, then the second cloud AI, then local Ollama. None if all fail."""
    return (
        gemini(prompt, json_mode=json_mode)
        or cloud2(prompt, json_mode=json_mode)
        or ollama(prompt, json_mode=json_mode)
    )


# =====================================================================
# 4. Quiz generation
# =====================================================================

def _normalise(text: str) -> str:
    return " ".join(re.findall(r"[a-z0-9]+", strip_images(text).lower()))


def _evidence_in_notes(evidence: str, notes_sentences: List[str]) -> bool:
    """Is the quoted evidence really in the notes? Exact (ignoring case/punctuation), or 80% of its words in one sentence."""
    quote = _normalise(evidence)
    if len(quote) < 15:
        return False
    if quote in _normalise(" ".join(notes_sentences)):
        return True
    words = set(quote.split())
    return any(len(words & set(_normalise(s).split())) >= 0.8 * len(words) for s in notes_sentences)


def _answer_in_evidence(answer: str, evidence: str) -> bool:
    """Does the evidence actually contain the correct answer? (60% of its meaningful words)"""
    answer_words = [w for w in _normalise(answer).split() if w not in STOP_WORDS]
    if not answer_words:
        return True   # e.g. 'True', 'All of the above': nothing to check
    evidence_words = set(_normalise(evidence).split())
    return sum(w in evidence_words or w.rstrip("s") in evidence_words for w in answer_words) >= 0.6 * len(answer_words)


def _closest_heading(topic: str, headings: List[str]) -> str:
    """Map the AI's topic name onto the notes' own heading that shares the most words."""
    if not headings:
        return topic

    def stems(text):   # first 5 letters, so 'normal forms' matches 'normalization'
        return {w[:5] for w in _normalise(text).split() if w not in STOP_WORDS}

    wanted = stems(topic)
    best = max(headings, key=lambda h: len(wanted & stems(h)))
    return best if wanted & stems(best) else topic


def _from_llm(subject: str, text: str, n: int, lang: str = "en"):
    """Ask the AI for n MCQs as JSON. Each must quote the line of the notes that proves its answer;
    questions whose quote isn't in the notes, or doesn't contain the answer, are dropped.
    Returns None if the AI fails or too few questions can be proved."""
    source = (
        "Use ONLY these study notes. Every question and its correct answer must be stated in the notes; "
        "do not add facts from outside them.\n"
        f"Study notes:\n{text[:12000]}"
    )
    headings = [h for h, _ in _sections(text) if h != "General"]
    headings = list(dict.fromkeys(headings))[:30]
    topic_rule = (f"The topic must be one of these headings from the notes: {'; '.join(headings)}. " if headings
                  else "Give each question a short topic name (2-4 words) taken from the notes. ")
    prompt = (
        f"Write {n} multiple-choice exam questions for engineering students on {subject}. {source}\n"
        "Cover the most important concepts across different parts of the notes, not small details. "
        "Never ask about page headers or footers, page numbers, the teacher's or author's name, the college or department, "
        "the course code or the module number: they are not study material. "
        "Each question has exactly one correct option; the three wrong options must be plausible but clearly wrong according to the notes. "
        f"Write the questions and options in {LANGS.get(lang, 'English')}; keep technical terms in English where natural. "
        + topic_rule +
        "For every question copy, word for word, the sentence from the notes that proves the correct answer (\"evidence\"), "
        "and give a one-sentence explanation of why that option is correct. "
        'Return JSON only: [{"topic": str, "text": str, "options": [4 strings], "answer_index": 0-3, '
        '"evidence": "exact sentence from the notes", "explanation": str}]'
    )
    if text and "[Figure " in text:
        prompt += ("\nLines starting with [Figure N] describe diagrams/pictures that the student will SEE next to the question. "
                   "Make about one third of the questions about these figures. For such a question add \"figure\": N, "
                   "and write the question so it refers to 'the figure' (e.g. 'In the figure, which ...') without giving the answer away.")
        prompt = prompt.replace('"explanation": str}]', '"explanation": str, "figure": N or null}]')

    raw = llm(prompt, json_mode=True)
    if not raw:
        return None
    try:
        items = json.loads(raw)
        if isinstance(items, dict):   # local models often wrap the list: {"questions": [...]}
            items = next((v for v in items.values() if isinstance(v, list)), [items] if "options" in items else [])

        notes_sentences = split_sentences(strip_images(text).replace("\n", " "))
        check_language = lang == "en"   # translated evidence can't be matched word for word
        questions = []
        for item in items[:n]:
            try:
                options = [str(o).strip() for o in item["options"]][:4]
                answer_index = int(item["answer_index"])
            except (KeyError, TypeError, ValueError):
                continue
            if len(options) != 4 or not 0 <= answer_index < 4 or not item.get("text") or len(set(o.lower() for o in options)) != 4:
                continue   # skip anything malformed
            evidence = str(item.get("evidence") or "").strip()
            if check_language and not (_evidence_in_notes(evidence, notes_sentences)
                                       and _answer_in_evidence(options[answer_index], evidence)):
                print(f"[quiz] dropped an AI question that the notes don't prove: {str(item['text'])[:80]}", flush=True)
                continue
            question = {
                "id": f"q{len(questions) + 1}",
                "topic": _closest_heading(str(item.get("topic") or subject), headings)[:40],
                "text": str(item["text"]),
                "options": options,
                "answer_index": answer_index,
                "explanation": str(item.get("explanation") or "").strip()[:400],
                "evidence": re.sub(r"\s*\[Figure \d+\]\s*", " ", evidence).strip()[:400],
            }
            figure = item.get("figure")
            if isinstance(figure, (int, str)) and str(figure).isdigit():
                question["figure"] = int(figure)
            questions.append(question)
        return questions if len(questions) >= 2 else None
    except Exception:
        return None


def generate(subject: str, text: Optional[str], n: int = 6, lang: str = "en"):
    """Make n questions (2-15) from the notes. Returns (questions, source) with source 'ai' or 'notes'."""
    n = max(2, min(n, 15))
    text, figure_ids = prepare_figures(clean_notes(text or ""))
    text = text.strip()

    # Questions only ever come from the user's notes, never from the AI's general knowledge.
    if not strip_images(text).strip():
        raise NotEnoughMaterial(
            f"No notes were given for '{subject}'. Upload or paste notes so questions can be generated from them."
        )
    if lang != "en" and not llm_enabled():
        raise NotEnoughMaterial("Kannada and Hindi quizzes need the AI (set LLM_API_KEY on the server). Choose English for now.")

    ai_questions = _from_llm(subject, text, n, lang)
    if ai_questions:
        if len(ai_questions) < n and lang == "en":
            # some AI questions were dropped as unproven: top up with questions taken straight from the notes
            try:
                extra = [q for q in _from_notes(text, n) if q["evidence"] not in {a["evidence"] for a in ai_questions}]
            except NotEnoughMaterial:
                extra = []
            for q in extra[: n - len(ai_questions)]:
                q["id"] = f"q{len(ai_questions) + 1}"
                ai_questions.append(q)
        return attach_figures(ai_questions, figure_ids), "ai"
    if lang != "en":
        raise NotEnoughMaterial("The AI could not create the quiz right now. Try again or choose English.")
    return attach_figures(_from_notes(text, n), figure_ids), "notes"


# =====================================================================
# 5. Pictures: diagrams, scanned pages and photos
#    In the notes a picture is a marker "[[img:<id>]]" followed by
#    "Figure: <what the AI saw in it>".
# =====================================================================

IMAGE_MARKER = re.compile(r"\[\[img:[0-9a-f]{6,32}\]\]")
FIGURE_LINE = re.compile(r"\[\[img:([0-9a-f]{6,32})\]\][ \t]*(?:Figure:[ \t]*([^\n]*))?")
FIGURE_TIME_LIMIT = int(os.getenv("FIGURE_TIME_LIMIT", "90"))   # seconds spent describing pictures per upload
FIGURES_PER_BATCH = 6
PARALLEL_BATCHES = 3


def strip_images(text: str) -> str:
    """Remove picture markers (the figure descriptions stay, they are normal text)."""
    return IMAGE_MARKER.sub(" ", text or "")


def vision_available() -> bool:
    """Can any AI look at pictures right now? (Gemini not paused, or a local vision model set)"""
    return bool(gemini_ready() or os.getenv("OLLAMA_VISION_MODEL"))


def vision(prompt: str, images: list, json_mode: bool = False, timeout: int = 40) -> Optional[str]:
    """Send text + images [(mime_type, bytes)] to Gemini; a local Ollama vision model is the backup."""
    global _gemini_paused_until
    key = os.getenv("LLM_API_KEY")

    if gemini_ready():
        parts = [{"text": prompt}]
        parts += [{"inline_data": {"mime_type": mime, "data": base64.b64encode(data).decode()}} for mime, data in images]
        config = {"responseMimeType": "application/json"} if json_mode else {}
        models = _gemini_models()
        busy_count = 0
        for model in models:
            try:
                r = httpx.post(GEMINI_URL.format(model=model), headers={"x-goog-api-key": key},
                               json={"contents": [{"parts": parts}], "generationConfig": config}, timeout=timeout)
            except Exception as e:
                print(f"[gemini-vision] {model} failed: {e}", flush=True)
                continue
            if r.status_code == 200:
                try:
                    return _gemini_text(r)
                except Exception:
                    continue
            if r.status_code in (429, 503):
                busy_count += 1
            print(f"[gemini-vision] {model} -> HTTP {r.status_code}", flush=True)
        if busy_count == len(models):
            _gemini_paused_until = time.time() + COOLDOWN

    model = os.getenv("OLLAMA_VISION_MODEL")   # must be a model that can see images (e.g. llava); text models can't
    if model:
        url = os.getenv("OLLAMA_URL", "http://localhost:11434").rstrip("/")
        body = {"model": model, "prompt": prompt, "stream": False, "think": False,
                "images": [base64.b64encode(data).decode() for _, data in images]}
        if json_mode:
            body["format"] = "json"
        try:
            r = httpx.post(f"{url}/api/generate", json=body, timeout=90)
            if r.status_code == 200:
                return r.json().get("response") or None
            print(f"[ollama-vision] {model} -> HTTP {r.status_code}: {r.text[:150]}", flush=True)
        except Exception as e:
            print(f"[ollama-vision] {model} failed: {e}", flush=True)
    return None


def prepare_figures(text: str):
    """Before writing questions: "[[img:id]] Figure: desc" becomes "[Figure N] desc".
    Returns (text, {N: image_id}) so questions about figure N can show its picture."""
    figure_ids = {}

    def replace(match):
        description = (match.group(2) or "").strip()
        if not description:
            return " "   # a picture without a description can't be asked about
        number = len(figure_ids) + 1
        figure_ids[number] = match.group(1)
        # tag every sentence, so any sentence picked for a question still points at the figure
        return " ".join(f"[Figure {number}] {s}" for s in split_sentences(description))

    return FIGURE_LINE.sub(replace, text or ""), figure_ids


def attach_figures(questions: list, figure_ids: dict) -> list:
    """Questions about a figure get its picture (shown above the question); the [Figure N] tag is removed."""
    for q in questions:
        number = q.pop("figure", None)
        tag = re.search(r"\[Figure (\d+)\]\s*", q["text"])
        if tag:
            number = number or int(tag.group(1))
            q["text"] = q["text"][:tag.start()] + q["text"][tag.end():]
            q["text"] = q["text"].replace("Fill in the blank: ", "Look at the figure. Fill in the blank: ", 1)
        if number in figure_ids:
            q["image"] = figure_ids[number]
        q["text"] = re.sub(r"\s*\[Figure \d+\]", "", q["text"]).strip()
    return questions


def _describe_batch(batch: list) -> List[str]:
    """One AI call for up to 6 pictures. Returns one description per picture ('' if none)."""
    raw = vision(
        f"These are {len(batch)} figures from a student's study notes, in order. Read EACH figure completely and write it out "
        "as study notes in plain sentences (up to 8): what kind of figure it is; ALL text and labels in it exactly as written; "
        "every box, arrow and connection (what connects to what, and the label on the line); steps of a flowchart in order; "
        "rows and values of a table; axes, units and trends of a chart; formulas exactly. Do not invent anything not visible. "
        "If a figure is only a logo or decoration, write an empty string. "
        'Return JSON only: {"figures": [string, ...]} with exactly one string per figure.',
        batch, json_mode=True)
    try:
        descriptions = json.loads(raw)["figures"] if raw else []
    except Exception:
        descriptions = []
    descriptions = [str(d).strip() for d in descriptions[:len(batch)]]
    return descriptions + [""] * (len(batch) - len(descriptions))


def describe_figures(images: list) -> List[str]:
    """Describe every picture with the AI: batches of 6, 3 batches at a time, within FIGURE_TIME_LIMIT.
    Pictures the AI doesn't reach in time are kept without a description, so an upload never hangs."""
    descriptions = [""] * len(images)
    if not images or not vision_available():
        return descriptions

    waiting = [(start, images[start:start + FIGURES_PER_BATCH]) for start in range(0, len(images), FIGURES_PER_BATCH)]
    deadline = time.time() + FIGURE_TIME_LIMIT
    pool = ThreadPoolExecutor(max_workers=PARALLEL_BATCHES)
    running = {}   # future -> index of its first picture
    try:
        while waiting or running:
            while waiting and len(running) < PARALLEL_BATCHES and vision_available() and time.time() < deadline:
                start, batch = waiting.pop(0)
                running[pool.submit(_describe_batch, batch)] = start
            if not running:
                break   # AI busy or out of time
            finished, _ = wait(list(running), timeout=max(1, deadline - time.time()), return_when=FIRST_COMPLETED)
            if not finished:
                print("[figures] time limit reached - keeping the remaining pictures without explanations", flush=True)
                break
            for future in finished:
                start = running.pop(future)
                for offset, description in enumerate(future.result()):
                    descriptions[start + offset] = description
    finally:
        pool.shutdown(wait=False, cancel_futures=True)

    described = sum(1 for d in descriptions if d)
    if described < len(descriptions):
        print(f"[figures] explained {described} of {len(descriptions)} pictures (AI busy or slow); the rest are shown without text", flush=True)
    return descriptions


def read_pages(images: list) -> str:
    """OCR: turn photos or scans of notes (printed or handwritten) into text, 4 pages per AI call."""
    texts = []
    for start in range(0, len(images), 4):
        if not vision_available():
            break
        text = vision(
            "These are photos or scans of study notes (printed or handwritten). Write out ALL the text exactly, in reading order, "
            "keeping headings on their own lines. For diagrams, write one line starting with 'Figure:' that explains it. "
            "Return only the notes text.", images[start:start + 4])
        if text:
            texts.append(text.strip())
    return "\n\n".join(texts)


# =====================================================================
# 6. Study Companion: find the right passages (BM25), then answer from them
# =====================================================================

BM25_K1 = 1.2    # how fast repeated words stop adding score
BM25_B = 0.75    # how much long passages are penalised


def _passages(text: str, size: int = 3):
    """Cut notes into passages of `size` sentences, each with its section heading."""
    passages = []
    for heading, body in _sections(clean_notes(text)):
        sentences = split_sentences(body)
        for i in range(0, len(sentences), size):
            passages.append((heading, " ".join(sentences[i:i + size])))
    return passages


def retrieve(question: str, docs: List[dict], k: int = 3):
    """docs: [{title, text}]. Returns the k passages that best match the question, ranked with BM25:

        score = sum over question words t of  IDF(t) * tf * (k1 + 1) / (tf + k1 * (1 - b + b * length / average_length))
        IDF(t) = ln(1 + (N - df + 0.5) / (df + 0.5))

    Rare words (like 'BCNF') count more than common ones, and long passages don't win just by being long.
    """
    import math

    passages = []
    for doc in docs:
        for heading, body in _passages(doc["text"]):
            passages.append({"source": doc["title"], "heading": heading, "text": body,
                             "tokens": tokens(heading + " " + body)})
    if not passages:
        return []

    question_words = set(tokens(question))
    total = len(passages)
    doc_freq = Counter(t for p in passages for t in set(p["tokens"]))   # in how many passages each word appears
    average_length = sum(len(p["tokens"]) for p in passages) / total or 1

    for p in passages:
        term_freq = Counter(p["tokens"])
        length = len(p["tokens"]) or 1
        score = 0.0
        for t in question_words:
            if t not in term_freq:
                continue
            idf = math.log(1 + (total - doc_freq[t] + 0.5) / (doc_freq[t] + 0.5))
            tf = term_freq[t]
            score += idf * tf * (BM25_K1 + 1) / (tf + BM25_K1 * (1 - BM25_B + BM25_B * length / average_length))
        p["score"] = score

    best = sorted([p for p in passages if p["score"] > 0], key=lambda p: -p["score"])[:k]
    return [{"source": p["source"], "heading": p["heading"], "text": p["text"]} for p in best]


def answer(question: str, passages: List[dict], lang: str = "en"):
    """Answer only from the given passages, citing them as [1], [2]. Returns (text or None, 'ai'/'notes'/'none')."""
    if not passages:
        return None, "none"
    if llm_enabled():
        context = "\n\n".join(f"[{i + 1}] ({p['source']} / {p['heading']}) {p['text']}" for i, p in enumerate(passages))
        reply = llm(
            f"You are a study companion for an engineering student. Answer the question using ONLY the notes below. "
            f"If the notes do not contain the answer, say so. Answer in {LANGS.get(lang, 'English')}, in 2-5 sentences, "
            f"and cite note numbers like [1].\n\nNotes:\n{context}\n\nQuestion: {question}"
        )
        if reply:
            return reply.strip(), "ai"
    return None, "notes"


# =====================================================================
# 7. Courses: split a subject into parts of similar size
# =====================================================================

def _balanced_groups(units: list, n: int) -> list:
    """Cut the ordered units into n groups whose sizes are as even as possible (dynamic programming).

    cost[k][j] = smallest total of (group size - target)^2 when the first j units form k groups.
    cost[k][j] = min over i < j of  cost[k-1][i] + (size of units i..j - target)^2
    Squaring punishes one very big group more than several small differences.
    Time O(n * m^2) for m units.
    """
    sizes = [len(body) for _, body in units]
    m = len(units)
    if m <= n:
        return [[unit] for unit in units]

    prefix = [0]                       # prefix[j] = total size of the first j units
    for size in sizes:
        prefix.append(prefix[-1] + size)
    target = prefix[-1] / n

    INF = float("inf")
    cost = [[INF] * (m + 1) for _ in range(n + 1)]
    cut = [[0] * (m + 1) for _ in range(n + 1)]   # where the last group starts, to rebuild the answer
    cost[0][0] = 0.0
    for k in range(1, n + 1):
        for j in range(k, m - (n - k) + 1):          # leave at least one unit for every remaining group
            for i in range(k - 1, j):
                if cost[k - 1][i] == INF:
                    continue
                c = cost[k - 1][i] + (prefix[j] - prefix[i] - target) ** 2
                if c < cost[k][j]:
                    cost[k][j] = c
                    cut[k][j] = i

    groups = []
    end = m
    for k in range(n, 0, -1):
        start = cut[k][end]
        groups.append(units[start:end])
        end = start
    return groups[::-1]


def _units_for_splitting(sections) -> list:
    """Sections become units; a long section (over 1,600 characters) is cut into paragraph-sized pieces."""
    units = []
    for heading, body in sections:
        sentences = split_sentences(body)
        if len(body) > 1600 and len(sentences) > 8:
            step = max(4, len(sentences) // max(2, round(len(body) / 1200)))
            for i in range(0, len(sentences), step):
                units.append((heading, " ".join(sentences[i:i + step])))
        else:
            units.append((heading, body))
    return units


def _split_by_sentences(units: list, n: int) -> list:
    """For notes with fewer sections than parts: share the sentences out evenly instead.
    Each sentence keeps its own heading, so part titles stay accurate."""
    pairs = [(heading, sentence) for heading, body in units for sentence in split_sentences(body)]
    if len(pairs) < n * 2:
        raise NotEnoughMaterial("The PDF needs more content to make 4 parts (at least a few pages of text).")
    per_part = len(pairs) / n
    groups = []
    for i in range(n):
        chunk = pairs[round(i * per_part):round((i + 1) * per_part)]
        by_heading = {}
        for heading, sentence in chunk:
            by_heading.setdefault(heading, []).append(sentence)
        groups.append([(heading, " ".join(sentences)) for heading, sentences in by_heading.items()])
    return groups


def _part_title(group: list, terms: List[str], index: int, earlier: list) -> str:
    """A part is named after its headings (at most two), else its top key terms. Repeats get a suffix."""
    headings = []
    for heading, _ in group:
        if heading not in headings and heading != "General":
            headings.append(heading)
    if headings:
        title = " & ".join(headings[:2])
    else:
        title = ", ".join(terms[:2]).title() or f"Part {index + 1}"

    already_used = any(p["title"] == title or p["title"].startswith(title + " (") for p in earlier)
    if already_used:
        extra = next((t for t in terms if t.lower() not in title.lower()), "")
        title = f"{title} ({extra})" if extra else f"{title} (cont.)"
    return title[:70]


def split_parts(text: str, n: int = 4):
    """Split notes into n parts of similar size, keeping sections together.
    Returns [{title, text, key_terms}]."""
    sections = [(heading, body) for heading, body in _sections(clean_notes(text)) if body.strip()]
    units = _units_for_splitting(sections)

    if len(units) < n:
        groups = _split_by_sentences(units, n)
    else:
        groups = _balanced_groups(units, n)

    parts = []
    for i, group in enumerate(groups[:n]):
        body = "\n\n".join((f"{heading}\n" if heading != "General" else "") + text_ for heading, text_ in group)
        terms = key_terms(" ".join(text_ for _, text_ in group))[:6]
        parts.append({"title": _part_title(group, terms, i, parts), "text": body, "key_terms": terms})
    return parts


def part_questions(part_label: str, text: str, n: int, lang: str = "en", subject: str = ""):
    """Questions for one part. Every question's topic is the part's label, so results map back to parts."""
    try:
        questions, source = generate(subject or part_label, text, n, lang)
    except NotEnoughMaterial:
        return [], "none"
    for i, q in enumerate(questions):
        q["topic"] = part_label
        q["id"] = f"q{i + 1}"
    return questions, source
