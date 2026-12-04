"""
main.py - the ClassMind API server (FastAPI).

Run it with:  python -m uvicorn main:app --host 0.0.0.0 --port 8000

Sections in this file:
   1. Settings and app setup
   2. Accounts: sign up, email verification, login, password reset
   3. Reading notes: PDFs, photos, scans and their pictures
   4. Quizzes and results (students)
   5. Tests (teachers assign them to a class)
   6. Saved notes and the Study Companion
   7. Courses: a subject PDF -> 4 parts + a final assessment + a report
   8. Weekly AI quizzes (teacher schedules)
   9. Class notes for students
  10. Viva and interview (free voice examiner)
  11. Subject notes shared by teachers
  12. Library: saved files (notes, lab manuals, question papers ...)
  13. Health check

How it works in short:
  - All data lives in one dictionary, DB, and is saved by storage.py (Supabase or a JSON file).
  - Logged-in requests send "Authorization: Bearer <token>"; require("student") / require("teacher")
    checks the token and the role before an endpoint runs.
  - Everything to do with AI, text and pictures is in quizgen.py.
  - Privacy: teachers only ever see results of tests they assigned. Practice, courses and
    viva sessions belong to the student alone.
"""
import asyncio
import hashlib
import io
import json
import os
import re
import secrets
import time
import uuid
from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timedelta, timezone
from typing import Dict, List, Literal, Optional

import httpx
from dotenv import load_dotenv
from fastapi import Depends, FastAPI, File, Form, Header, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from PIL import Image
from pydantic import BaseModel, Field

import quizgen
import storage

load_dotenv()


# =====================================================================
# 1. Settings and app setup
# =====================================================================

ALLOWED_ORIGINS = [o.strip() for o in os.getenv("ALLOWED_ORIGINS", "http://localhost:3000").split(",") if o.strip()]
N8N_WEBHOOK_URL = os.getenv("N8N_WEBHOOK_URL", "")
N8N_REMINDER_URL = os.getenv("N8N_REMINDER_URL", "")
N8N_RESET_URL = os.getenv("N8N_RESET_URL", "")
N8N_VERIFY_URL = os.getenv("N8N_VERIFY_URL", "")
N8N_FILES_URL = os.getenv("N8N_FILES_URL", "")      # emails a class when a teacher shares a file
SITE_URL = os.getenv("SITE_URL", "").rstrip("/")    # the website address, used for links in emails
SESSION_DAYS = int(os.getenv("SESSION_DAYS", "7"))
DATA_FILE = os.getenv("DATA_FILE", "classmind_data.json")

app = FastAPI(title="ClassMind API", version="1.0.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=ALLOWED_ORIGINS,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Supabase PostgreSQL when DATABASE_URL is set, otherwise a local JSON file
STORE = storage.Store(DATA_FILE)
DB = STORE.load()


def save():
    """Write the changes in DB to storage. Called after every change."""
    STORE.save(DB)


def now() -> str:
    """Current time in UTC as text (ISO format), so times compare and sort correctly as strings."""
    return datetime.now(timezone.utc).isoformat()


def in_minutes(minutes: int) -> str:
    return (datetime.now(timezone.utc) + timedelta(minutes=minutes)).isoformat()


def norm(text: Optional[str]) -> str:
    """Normalise a class name for comparing: ' CSE  5a ' == 'cse 5A'."""
    return " ".join((text or "").split()).lower()


def tidy(text: Optional[str]) -> str:
    """Collapse repeated spaces: '  CSE   5A ' -> 'CSE 5A'."""
    return " ".join((text or "").split())


def new_id(length: int) -> str:
    return uuid.uuid4().hex[:length]


def students_in_class(class_name: str) -> List[dict]:
    return [u for u in DB["users"].values() if u["role"] == "student" and norm(u.get("class_name")) == norm(class_name)]


# =====================================================================
# 2. Accounts
# =====================================================================
Role = Literal["student", "teacher"]
CODE_MINUTES = 15      # verification and reset codes are valid this long
CODE_TRIES = 5         # wrong tries allowed per code


def hash_pw(password: str, salt: str) -> str:
    """PBKDF2-HMAC-SHA256 with 200,000 rounds: slow on purpose, so stolen hashes are hard to crack."""
    return hashlib.pbkdf2_hmac("sha256", password.encode(), salt.encode(), 200_000).hex()


def public_user(u: dict) -> dict:
    """What the browser may see about a user (never the password hash)."""
    return {"email": u["email"], "name": u["name"], "role": u["role"], "class_name": u.get("class_name")}


def current_user(authorization: Optional[str] = Header(None)) -> dict:
    """Find the signed-in user from the 'Authorization: Bearer <token>' header, or answer 401."""
    if not authorization or not authorization.lower().startswith("bearer "):
        raise HTTPException(401, "Please sign in.")
    token = authorization.split(" ", 1)[1].strip()
    session = DB["tokens"].get(token)
    if not isinstance(session, dict) or session.get("exp", "") < now():
        DB["tokens"].pop(token, None)
        raise HTTPException(401, "Your session has expired. Please sign in again.")
    user = DB["users"].get(session["email"])
    if not user:
        raise HTTPException(401, "Your session has expired. Please sign in again.")
    return user


def require(role: str):
    """Use as Depends(require("teacher")): the endpoint only runs for a signed-in user with that role."""
    def check_role(user: dict = Depends(current_user)):
        if user["role"] != role:
            raise HTTPException(403, f"This page is only for {role}s.")
        return user

    return check_role


class SignupBody(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    email: str = Field(min_length=3, max_length=120)
    password: str = Field(min_length=6, max_length=100)
    role: Role
    class_name: Optional[str] = None


class LoginBody(BaseModel):
    email: str
    password: str
    role: Role


def _issue_token(email: str) -> str:
    """Start a session: a random 32-byte token valid for SESSION_DAYS. Old expired sessions are cleaned up."""
    token = secrets.token_urlsafe(32)
    expires = (datetime.now(timezone.utc) + timedelta(days=SESSION_DAYS)).isoformat()
    DB["tokens"][token] = {"email": email, "exp": expires}

    expired = [t for t, s in DB["tokens"].items() if not isinstance(s, dict) or s.get("exp", "") < now()]
    for t in expired:
        DB["tokens"].pop(t, None)
    return token


def _new_code(store: str, email: str) -> str:
    """Create a 6-digit code for email verification ("verifies") or password reset ("resets").
    Only its hash is stored; it is valid CODE_MINUTES and allows CODE_TRIES wrong tries."""
    code = f"{secrets.randbelow(10**6):06d}"
    salt = secrets.token_hex(8)
    DB[store][email] = {"salt": salt, "hash": hash_pw(code, salt), "sent": now(), "exp": in_minutes(CODE_MINUTES), "tries": 0}
    return code


def _check_code(store: str, email: str, code: str):
    """Answer an error unless the code is right. A used code is deleted."""
    record = DB[store].get(email)
    if not record or record["exp"] < now():
        raise HTTPException(400, "The code has expired. Request a new one.")
    if record["tries"] >= CODE_TRIES:
        DB[store].pop(email, None)
        save()
        raise HTTPException(429, "Too many wrong codes. Request a new one.")
    if not secrets.compare_digest(record["hash"], hash_pw(code.strip(), record["salt"])):
        record["tries"] += 1
        save()
        raise HTTPException(400, f"Wrong code. {CODE_TRIES - record['tries']} tries left.")
    DB[store].pop(email, None)


async def _send_verify(u: dict) -> bool:
    code = _new_code("verifies", u["email"])
    save()
    return await notify_n8n({"event": "verify_email", "email": u["email"], "name": u["name"], "role": u["role"], "code": code}, N8N_VERIFY_URL)


@app.post("/auth/signup")
async def signup(body: SignupBody):
    email = body.email.strip().lower()
    if not re.fullmatch(r"[^@\s]+@[^@\s]+\.[a-z]{2,}", email):
        raise HTTPException(400, "Enter a valid email address.")
    existing = DB["users"].get(email)
    if existing and existing.get("verified", True):
        raise HTTPException(409, "An account with this email already exists. Sign in instead.")
    if body.role == "student" and not (body.class_name or "").strip():
        raise HTTPException(400, "Students must enter their class.")
    salt = secrets.token_hex(16)
    DB["users"][email] = {
        "email": email,
        "name": body.name.strip(),
        "role": body.role,
        "class_name": tidy(body.class_name) or None,
        "salt": salt,
        "pw": hash_pw(body.password, salt),
        "created": now(),
        # without the email workflow configured (local testing) accounts are active straight away
        "verified": not N8N_VERIFY_URL,
    }
    u = DB["users"][email]
    if u["verified"]:
        token = _issue_token(email)
        save()
        return {"token": token, "user": public_user(u)}
    if not await _send_verify(u):
        DB["users"].pop(email, None)
        save()
        raise HTTPException(502, "Could not send the verification email. Try again in a minute.")
    return {"status": "verify", "email": email, "message": f"We emailed a 6-digit code to {email}. Enter it to activate your account."}


class VerifyBody(BaseModel):
    email: str
    code: str = Field(min_length=6, max_length=6)


class ResendBody(BaseModel):
    email: str


@app.post("/auth/verify")
def verify_email(body: VerifyBody):
    email = body.email.strip().lower()
    u = DB["users"].get(email)
    if not u:
        raise HTTPException(404, "No sign-up found for this email. Sign up again.")
    if not u.get("verified", True):
        _check_code("verifies", email, body.code)
        u["verified"] = True
    token = _issue_token(email)
    save()
    return {"token": token, "user": public_user(u)}


@app.post("/auth/resend-verify")
async def resend_verify(body: ResendBody):
    email = body.email.strip().lower()
    u = DB["users"].get(email)
    if u and not u.get("verified", True):
        last = DB["verifies"].get(email, {}).get("sent", "")
        if last and (datetime.now(timezone.utc) - datetime.fromisoformat(last)).total_seconds() < 60:
            raise HTTPException(429, "Please wait a minute before asking for another code.")
        if not await _send_verify(u):
            raise HTTPException(502, "Could not send the verification email. Try again in a minute.")
    return {"status": "sent", "message": "A new 6-digit code has been emailed. It is valid for 15 minutes."}


@app.post("/auth/login")
async def login(body: LoginBody):
    email = body.email.strip().lower()
    u = DB["users"].get(email)
    if not u or not secrets.compare_digest(u["pw"], hash_pw(body.password, u["salt"])):
        raise HTTPException(401, "Wrong email or password.")
    if u["role"] != body.role:
        raise HTTPException(403, f"This is a {u['role']} account. Use the {u['role']} portal.")
    if not u.get("verified", True):
        if not DB["verifies"].get(email) or DB["verifies"][email]["exp"] < now():
            await _send_verify(u)
        raise HTTPException(403, "EMAIL_NOT_VERIFIED: Verify your email first. We sent a 6-digit code to your inbox.")
    token = _issue_token(email)
    save()
    return {"token": token, "user": public_user(u)}


class ForgotBody(BaseModel):
    email: str
    role: Role


class ResetBody(BaseModel):
    email: str
    code: str = Field(min_length=6, max_length=6)
    new_password: str = Field(min_length=6, max_length=100)


@app.post("/auth/forgot")
async def forgot(body: ForgotBody):
    """Emails a 6-digit reset code (valid 15 minutes) through n8n."""
    if not N8N_RESET_URL:
        raise HTTPException(503, "Password reset email is not set up on the server (N8N_RESET_URL).")
    email = body.email.strip().lower()
    u = DB["users"].get(email)
    if u and u["role"] == body.role:
        code = _new_code("resets", email)
        save()
        await notify_n8n({"event": "password_reset", "email": email, "name": u["name"], "code": code}, N8N_RESET_URL)
    # same answer whether or not the account exists (privacy)
    return {"status": "sent", "message": "If this account exists, a 6-digit code has been emailed. It is valid for 15 minutes."}


@app.post("/auth/reset")
def reset(body: ResetBody):
    email = body.email.strip().lower()
    _check_code("resets", email, body.code)
    u = DB["users"][email]
    u["salt"] = secrets.token_hex(16)
    u["pw"] = hash_pw(body.new_password, u["salt"])
    u["verified"] = True   # the code reached their inbox, so the email is theirs

    # sign out everywhere else
    old_sessions = [t for t, s in DB["tokens"].items() if isinstance(s, dict) and s.get("email") == email]
    for t in old_sessions:
        DB["tokens"].pop(t, None)
    token = _issue_token(email)
    save()
    return {"token": token, "user": public_user(u)}


@app.post("/auth/logout")
def logout(authorization: Optional[str] = Header(None)):
    """End this session (the token stops working)."""
    if authorization and " " in authorization:
        DB["tokens"].pop(authorization.split(" ", 1)[1].strip(), None)
        save()
    return {"status": "ok"}


@app.get("/me")
def me(user: dict = Depends(current_user)):
    return public_user(user)


# =====================================================================
# 3. Reading notes: PDFs, photos, scans and their pictures
#    Pictures are saved as JPEG files in images/ and appear in the notes
#    as "[[img:<id>]] Figure: <description by the AI>".
# =====================================================================
IMAGES_DIR = os.path.join(os.path.dirname(os.path.abspath(DATA_FILE)), "images")
os.makedirs(IMAGES_DIR, exist_ok=True)
MAX_FIGURES = int(os.getenv("MAX_FIGURES", "40"))


def _save_image(pil_img) -> Optional[tuple]:
    """Store a picture as a web-friendly JPEG; returns (image_id, jpeg_bytes). Skips tiny icons/logos and blank images."""
    try:
        img = pil_img.convert("RGB")
    except Exception:
        return None
    w, h = img.size
    if w < 100 or h < 60:
        return None
    if img.getextrema() and all(lo == hi for lo, hi in img.getextrema()):
        return None  # a flat colour block
    img.thumbnail((1400, 1400))
    buf = io.BytesIO()
    img.save(buf, "JPEG", quality=82)
    data = buf.getvalue()
    iid = hashlib.sha256(data).hexdigest()[:20]
    path = os.path.join(IMAGES_DIR, f"{iid}.jpg")
    if not os.path.exists(path):
        with open(path, "wb") as f:
            f.write(data)
    return iid, data


@app.get("/images/{iid}")
def get_image(iid: str):
    if not re.fullmatch(r"[0-9a-f]{6,32}", iid):
        raise HTTPException(404, "Image not found.")
    path = os.path.join(IMAGES_DIR, f"{iid}.jpg")
    if not os.path.exists(path):
        raise HTTPException(404, "Image not found.")
    return FileResponse(path, media_type="image/jpeg", headers={"Cache-Control": "public, max-age=31536000, immutable"})


def _place_figures(page_text: str, figures: list) -> str:
    """Put each figure right after the line its description matches best (at least 2 shared words),
    finishing that sentence first. Figures that match nothing go at the end of the page."""
    if not figures:
        return page_text
    lines = page_text.split("\n")
    figures_after_line = defaultdict(list)
    for marker, description in figures:
        wanted = set(quizgen.tokens(description or ""))
        best_line, best_score = len(lines) - 1, 0
        for i, line in enumerate(lines):
            score = len(wanted & set(quizgen.tokens(line)))
            if score > best_score:
                best_line, best_score = i, score
        if best_score >= 2:
            while best_line < len(lines) - 1 and not lines[best_line].rstrip().endswith((".", ":", "?", "!")):
                best_line += 1
        else:
            best_line = len(lines) - 1
        figures_after_line[best_line].append(marker)

    result = []
    for i, line in enumerate(lines):
        result.append(line)
        result.extend(figures_after_line.get(i, []))
    return "\n".join(result)


SCAN_TIME_LIMIT = 120   # never spend more than 2 minutes reading scanned pages


async def _read_pdf(data: bytes):
    """PDF -> (notes text, number of figures, number of scanned pages read)."""
    from pypdf import PdfReader
    try:
        pages = PdfReader(io.BytesIO(data)).pages[:200]
    except Exception:
        raise HTTPException(400, "Could not read this PDF.")

    # 1. text and pictures of every page
    page_texts, page_images, seen_ids, image_pages = [], [], set(), Counter()
    for page in pages:
        try:
            page_texts.append(page.extract_text() or "")
        except Exception:
            page_texts.append("")
        images = []
        try:
            for picture in page.images:
                if len(seen_ids) >= MAX_FIGURES * 2:
                    break
                saved = _save_image(picture.image)
                if saved:
                    image_pages[saved[0]] += 1
                if saved and saved[0] not in seen_ids:   # the same picture is kept once
                    seen_ids.add(saved[0])
                    images.append(saved)
        except Exception:
            pass
        page_images.append(images)

    # a picture on many pages (college logo in the header) is not a figure: skip it, which also saves AI time
    if len(pages) >= 3:
        logos = {i for i, c in image_pages.items() if c >= max(2, len(pages) * 0.3)}
        page_images = [[im for im in images if im[0] not in logos] for images in page_images]

    # headers, footers and page numbers repeat on every page: they are not notes
    page_texts = quizgen.strip_page_furniture(page_texts)

    # 2. pages with (almost) no text but a picture are scans: let the AI read them
    scanned = 0
    scan_pages = [i for i, text in enumerate(page_texts) if len(text.strip()) < 40 and page_images[i]]
    if scan_pages:
        if not quizgen.llm_enabled():
            if not any(len(text.strip()) >= 40 for text in page_texts):
                raise HTTPException(400, "This PDF is scanned (pictures of pages). Reading scans needs the AI (LLM_API_KEY). Paste the notes as text instead.")
        else:
            deadline = time.time() + SCAN_TIME_LIMIT
            for i in scan_pages:
                if not quizgen.vision_available() or time.time() > deadline:
                    print("[scan] AI busy or time limit reached - remaining scanned pages kept as pictures", flush=True)
                    break
                page_photos = [("image/jpeg", jpeg) for _, jpeg in page_images[i][:2]]
                text = await asyncio.to_thread(quizgen.read_pages, page_photos)
                if text:
                    page_texts[i] = text
                    page_images[i] = page_images[i][2:]   # the page itself is now text; keep any extra figures
                    scanned += 1

    # 3. describe the figures with the AI, then place each one in its page's text
    all_figures = [(page, image_id, jpeg) for page, images in enumerate(page_images) for image_id, jpeg in images][:MAX_FIGURES]
    descriptions = [""] * len(all_figures)
    if all_figures and quizgen.llm_enabled():
        descriptions = await asyncio.to_thread(quizgen.describe_figures, [("image/jpeg", jpeg) for _, _, jpeg in all_figures])

    figures_per_page = defaultdict(list)
    for (page, image_id, _), description in zip(all_figures, descriptions):
        marker = f"[[img:{image_id}]]" + (f" Figure: {description}" if description else "")
        figures_per_page[page].append((marker, description))
    text = quizgen.clean_notes("\n".join(_place_figures(page_texts[i], figures_per_page[i]) for i in range(len(page_texts))))

    if len(quizgen.strip_images(text).strip()) < 50:
        raise HTTPException(400, "This PDF has no readable text. Upload clearer pages or paste the notes as text.")
    return text, len(all_figures), scanned


async def _read_photo(data: bytes) -> str:
    """Photo of notes -> the photo itself plus its text (read by the AI)."""
    if not quizgen.llm_enabled():
        raise HTTPException(400, "Reading photos of notes needs the AI (LLM_API_KEY or OLLAMA_MODEL). Paste the notes as text instead.")
    try:
        saved = _save_image(Image.open(io.BytesIO(data)))
    except Exception:
        raise HTTPException(400, "Could not open this image.")
    if not saved:
        raise HTTPException(400, "This image is too small to read.")
    image_id, jpeg = saved
    text = await asyncio.to_thread(quizgen.read_pages, [("image/jpeg", jpeg)])
    if not text or len(text.strip()) < 30:
        raise HTTPException(422, "Could not read text from this photo. Try a clearer, well-lit photo.")
    return f"[[img:{image_id}]]\n{text}"


async def _extract(name: str, data: bytes):
    """Any uploaded notes file -> (notes text, number of figures, number of scanned pages read)."""
    name = name.lower()
    if name.endswith(".pdf"):
        return await _read_pdf(data)
    if name.endswith((".png", ".jpg", ".jpeg", ".webp")):
        return await _read_photo(data), 1, 1
    if name.endswith((".txt", ".md")):
        return quizgen.clean_notes(data.decode("utf-8", errors="ignore")), 0, 0
    raise HTTPException(400, "Upload a PDF, a photo (JPG/PNG) or a .txt file.")


MAX_UPLOAD = 25 * 1024 * 1024   # 25 MB


@app.post("/extract-text")
async def extract_text(file: UploadFile = File(...), user: dict = Depends(current_user)):
    """Uploaded PDF / photo / text file -> notes text (with picture markers)."""
    data = await file.read()
    if len(data) > MAX_UPLOAD:
        raise HTTPException(413, "File is larger than 25 MB.")
    text, figures, scanned = await _extract(file.filename or "", data)
    return {"filename": file.filename, "characters": len(quizgen.strip_images(text)), "figures": figures,
            "scanned_pages": scanned, "text": text[:200000]}


# =====================================================================
# 4. Quizzes and results (students)
# =====================================================================
Lang = Literal["en", "kn", "hi"]


class GenerateBody(BaseModel):
    subject: str = Field(min_length=1, max_length=120)
    material_text: Optional[str] = None
    num_questions: int = 6
    lang: Lang = "en"


def _public_quiz(qid: str) -> dict:
    q = DB["quizzes"][qid]
    return {
        "quiz_id": qid,
        "subject": q["subject"],
        "source": q["source"],
        # the answer, its explanation and the line from the notes are only shown after submitting
        "questions": [{k: v for k, v in x.items() if k not in ("answer_index", "explanation", "evidence")} for x in q["questions"]],
    }


def _make_quiz(subject: str, text: Optional[str], n: int, owner: str, lang: str = "en") -> str:
    try:
        questions, source = quizgen.generate(subject, text, n, lang)
    except quizgen.NotEnoughMaterial as e:
        raise HTTPException(422, str(e))
    qid = new_id(10)
    DB["quizzes"][qid] = {"subject": subject.strip(), "questions": questions, "source": source, "owner": owner, "created": now()}
    return qid


@app.post("/generate-quiz")
def generate_quiz(body: GenerateBody, user: dict = Depends(current_user)):
    qid = _make_quiz(body.subject, body.material_text, body.num_questions, user["email"], body.lang)
    save()
    return _public_quiz(qid)


@app.get("/quiz/{quiz_id}")
def get_quiz(quiz_id: str, user: dict = Depends(current_user)):
    if quiz_id not in DB["quizzes"]:
        raise HTTPException(404, "Quiz not found.")
    return _public_quiz(quiz_id)


class SubmitBody(BaseModel):
    quiz_id: str
    answers: Dict[str, int]
    seconds: Optional[int] = None


WEAK_BELOW = 0.6   # a topic under 60% correct is "weak"


def topic_list(stats: dict) -> list:
    """{topic: {correct, total}} -> [{topic, accuracy %, status}], weakest first."""
    topics = []
    for topic, counts in stats.items():
        if not counts["total"]:
            continue
        ratio = counts["correct"] / counts["total"]
        topics.append({"topic": topic, "accuracy": round(100 * ratio), "status": "weak" if ratio < WEAK_BELOW else "strong"})
    return sorted(topics, key=lambda t: t["accuracy"])


def add_topic_counts(total: dict, topics: dict):
    """Add one attempt's {topic: {correct, total}} into a running total."""
    for topic, counts in topics.items():
        total[topic]["correct"] += counts["correct"]
        total[topic]["total"] += counts["total"]


def empty_topic_counts():
    return defaultdict(lambda: {"correct": 0, "total": 0})


@app.post("/submit-attempt")
def submit_attempt(body: SubmitBody, user: dict = Depends(require("student"))):
    quiz = DB["quizzes"].get(body.quiz_id)
    if not quiz:
        raise HTTPException(404, "Quiz not found.")
    # mark every answer and count right answers per topic
    correct = 0
    stats = empty_topic_counts()
    review = []
    for q in quiz["questions"]:
        chosen = body.answers.get(q["id"])
        is_right = chosen == q["answer_index"]
        stats[q["topic"]]["total"] += 1
        if is_right:
            correct += 1
            stats[q["topic"]]["correct"] += 1
        chosen_text = q["options"][chosen] if chosen is not None and 0 <= chosen < len(q["options"]) else None
        review.append({"text": q["text"], "chosen": chosen_text, "correct": q["options"][q["answer_index"]],
                       "ok": is_right, "topic": q["topic"], "image": q.get("image"),
                       "explanation": q.get("explanation", ""), "evidence": q.get("evidence", "")})
    total = len(quiz["questions"])
    # is this quiz an assigned test? Tests must be open, and can be submitted only once
    test_id = next((tid for tid, t in DB["tests"].items() if t["quiz_id"] == body.quiz_id), None)
    if test_id and DB["tests"][test_id].get("status", "published") != "published":
        raise HTTPException(403, "This test is not open yet.")
    if test_id and any(a["student"] == user["email"] and a.get("test_id") == test_id for a in DB["attempts"]):
        raise HTTPException(409, "You have already submitted this test.")
    DB["attempts"].append({
        "student": user["email"], "quiz_id": body.quiz_id, "test_id": test_id, "subject": quiz["subject"],
        "score": correct, "total": total, "topics": dict(stats), "seconds": body.seconds, "at": now(),
        "course_id": quiz.get("course_id"),
    })
    save()
    return {"score": correct, "total": total, "percent": round(100 * correct / total), "topics": topic_list(stats), "review": review}


@app.get("/me/attempts")
def my_attempts(user: dict = Depends(require("student"))):
    mine = [a for a in DB["attempts"] if a["student"] == user["email"]]
    by_subject = defaultdict(lambda: {"score": 0, "total": 0, "count": 0})
    for a in mine:
        s = by_subject[a["subject"]]
        s["score"] += a["score"]
        s["total"] += a["total"]
        s["count"] += 1
    return {
        "attempts": [
            {"subject": a["subject"], "quiz_id": a["quiz_id"], "test_id": a.get("test_id"),
             "course_id": a.get("course_id"), "score": a["score"], "total": a["total"], "at": a["at"]}
            for a in reversed(mine)
        ],
        "subjects": sorted(
            [{"subject": k, "average": round(100 * v["score"] / v["total"]), "attempts": v["count"]} for k, v in by_subject.items() if v["total"]],
            key=lambda x: -x["attempts"],
        ),
    }


@app.delete("/me/attempts/practice")
def clear_practice_history(user: dict = Depends(require("student"))):
    """Delete the student's own practice quiz history. Tests set by teachers and course progress are kept."""
    keep, removed = [], 0
    for a in DB["attempts"]:
        if a["student"] == user["email"] and not a.get("test_id") and not a.get("course_id"):
            removed += 1
        else:
            keep.append(a)
    DB["attempts"][:] = keep
    save()
    return {"removed": removed}


@app.get("/me/gap-report")
def my_gap_report(user: dict = Depends(require("student"))):
    """Accuracy per topic over all of this student's quizzes and tests."""
    totals = empty_topic_counts()
    for a in DB["attempts"]:
        if a["student"] == user["email"]:
            add_topic_counts(totals, a["topics"])
    return {"topics": topic_list(totals)}


@app.get("/me/tests")
def my_tests(user: dict = Depends(require("student"))):
    done = {a["test_id"]: a for a in DB["attempts"] if a["student"] == user["email"] and a.get("test_id")}
    out = []
    for tid, t in DB["tests"].items():
        if norm(t["class_name"]) == norm(user.get("class_name")) and t.get("status", "published") == "published":
            a = done.get(tid)
            out.append({
                "test_id": tid, "title": t["title"], "quiz_id": t["quiz_id"], "due_date": t.get("due_date"),
                "teacher": DB["users"].get(t["teacher"], {}).get("name", ""), "done": bool(a),
                "score": a["score"] if a else None, "total": a["total"] if a else None,
            })
    return {"tests": list(reversed(out))}


# =====================================================================
# 5. Tests: teachers assign quizzes to a class
#    A test starts as a draft so the teacher can review and edit the questions,
#    then it is published to the class (and students are emailed through n8n).
# =====================================================================
class AssignBody(BaseModel):
    title: str = Field(min_length=1, max_length=120)
    class_name: str = Field(min_length=1, max_length=60)
    due_date: Optional[str] = None
    material_text: Optional[str] = None
    num_questions: int = 6
    lang: Lang = "en"
    publish: bool = False  # False = draft, teacher reviews questions first


async def notify_n8n(payload: dict, url: str = "") -> bool:
    """Send an event to an n8n workflow (it sends the emails). Returns False if n8n isn't set up or fails."""
    url = url or N8N_WEBHOOK_URL
    if not url:
        return False
    try:
        async with httpx.AsyncClient(timeout=20) as client:
            r = await client.post(url, json=payload)
            return r.status_code < 300
    except Exception:
        return False


@app.post("/assign-test")
async def assign_test(body: AssignBody, user: dict = Depends(require("teacher"))):
    if body.due_date:
        try:
            due = date.fromisoformat(body.due_date)
        except ValueError:
            raise HTTPException(400, "Due date must look like 2026-12-31.")
        if due < date.today():
            raise HTTPException(400, "Due date cannot be in the past.")
    qid = _make_quiz(body.title, body.material_text, body.num_questions, user["email"], body.lang)
    class_name = tidy(body.class_name)
    tid = new_id(8)
    DB["tests"][tid] = {"title": body.title.strip(), "quiz_id": qid, "class_name": class_name,
                        "due_date": body.due_date or None, "teacher": user["email"], "created": now(), "status": "draft"}
    save()
    if body.publish:
        return await _publish(tid, user)
    return {"test_id": tid, "quiz_id": qid, "status": "draft", "students": 0, "emailed": False, "automation_configured": bool(N8N_WEBHOOK_URL)}


async def _publish(tid: str, user: dict):
    """Open a test to its class and email the students."""
    t = DB["tests"][tid]
    t["status"] = "published"
    t["published"] = now()
    save()
    emails = [u["email"] for u in students_in_class(t["class_name"])]
    emailed = False
    if emails:
        emailed = await notify_n8n({"event": "test_assigned", "test_id": tid, "title": t["title"], "class_name": t["class_name"],
                                    "due_date": t.get("due_date"), "teacher": user["name"], "student_emails": emails})
    return {"test_id": tid, "quiz_id": t["quiz_id"], "status": "published", "students": len(emails), "emailed": emailed,
            "automation_configured": bool(N8N_WEBHOOK_URL)}


def _my_test(tid: str, user: dict) -> dict:
    t = DB["tests"].get(tid)
    if not t or t["teacher"] != user["email"]:
        raise HTTPException(404, "Test not found.")
    return t


@app.get("/teacher/tests/{tid}")
def teacher_test(tid: str, user: dict = Depends(require("teacher"))):
    t = _my_test(tid, user)
    q = DB["quizzes"][t["quiz_id"]]
    return {"test_id": tid, **{k: t.get(k) for k in ("title", "class_name", "due_date", "status")}, "source": q["source"], "questions": q["questions"]}


class QuestionEdit(BaseModel):
    id: str
    topic: str = Field(min_length=1, max_length=60)
    text: str = Field(min_length=3, max_length=500)
    options: List[str] = Field(min_length=2, max_length=6)
    answer_index: int
    image: Optional[str] = None


class QuestionsBody(BaseModel):
    questions: List[QuestionEdit] = Field(min_length=1, max_length=30)


@app.put("/teacher/tests/{tid}/questions")
def edit_questions(tid: str, body: QuestionsBody, user: dict = Depends(require("teacher"))):
    t = _my_test(tid, user)
    if any(a.get("test_id") == tid for a in DB["attempts"]):
        raise HTTPException(409, "Students have already submitted this test, so its questions can no longer change.")
    before = {q["id"]: q for q in DB["quizzes"][t["quiz_id"]]["questions"]}
    qs = []
    for i, q in enumerate(body.questions):
        opts = [o.strip() for o in q.options]
        if any(not o for o in opts) or len(set(o.lower() for o in opts)) != len(opts):
            raise HTTPException(400, f"Question {i + 1}: options must be filled in and different from each other.")
        if not 0 <= q.answer_index < len(opts):
            raise HTTPException(400, f"Question {i + 1}: choose the correct option.")
        item = {"id": f"q{i + 1}", "topic": q.topic.strip(), "text": q.text.strip(), "options": opts, "answer_index": q.answer_index}
        if q.image and re.fullmatch(r"[0-9a-f]{6,32}", q.image):
            item["image"] = q.image
        # keep the proof from the notes only if the teacher didn't change the question or its answer
        old = before.get(q.id)
        if old and old["text"] == item["text"] and old["options"][old["answer_index"]] == opts[q.answer_index]:
            for key in ("explanation", "evidence"):
                if old.get(key):
                    item[key] = old[key]
        qs.append(item)
    DB["quizzes"][t["quiz_id"]]["questions"] = qs
    save()
    return {"status": "saved", "questions": len(qs)}


@app.post("/teacher/tests/{tid}/publish")
async def publish_test(tid: str, user: dict = Depends(require("teacher"))):
    t = _my_test(tid, user)
    if t.get("status") == "published":
        raise HTTPException(409, "This test is already published.")
    return await _publish(tid, user)


@app.delete("/teacher/tests/{tid}")
def delete_test(tid: str, user: dict = Depends(require("teacher"))):
    _my_test(tid, user)
    DB["tests"].pop(tid)
    DB["attempts"] = [a for a in DB["attempts"] if a.get("test_id") != tid]
    save()
    return {"status": "deleted"}


@app.get("/teacher/summary")
def teacher_summary(user: dict = Depends(require("teacher"))):
    """The teacher's dashboard: their tests, submissions, class average and weak topics (their tests only)."""
    tests = {tid: t for tid, t in DB["tests"].items() if t["teacher"] == user["email"]}
    rows = []
    totals = empty_topic_counts()
    submissions_per_test = defaultdict(int)
    for a in DB["attempts"]:
        t = tests.get(a.get("test_id") or "")
        if not t:
            continue   # private practice is never shown to teachers
        name = DB["users"].get(a["student"], {}).get("name", a["student"])
        rows.append({"student": name, "test": t["title"], "score": a["score"], "total": a["total"], "at": a["at"]})
        submissions_per_test[a["test_id"]] += 1
        add_topic_counts(totals, a["topics"])
    avg = round(100 * sum(r["score"] / r["total"] for r in rows) / len(rows)) if rows else 0
    class_sizes = defaultdict(int)
    for u in DB["users"].values():
        if u["role"] == "student":
            class_sizes[norm(u.get("class_name"))] += 1
    return {
        "tests": [
            {"test_id": tid, "title": t["title"], "class_name": t["class_name"], "due_date": t.get("due_date"),
             "status": t.get("status", "published"), "submitted": submissions_per_test[tid], "class_size": class_sizes[norm(t["class_name"])]}
            for tid, t in reversed(list(tests.items()))
        ],
        "submissions": len(rows),
        "average": avg,
        "topics": topic_list(totals),
        "results": list(reversed(rows)),
    }


class ReminderBody(BaseModel):
    class_name: str = Field(min_length=1, max_length=60)


@app.post("/send-reminders")
async def send_reminders(body: ReminderBody, user: dict = Depends(require("teacher"))):
    """Email every student of a class their own weak topics (from tests this teacher assigned)."""
    my_tests = {tid for tid, t in DB["tests"].items() if t["teacher"] == user["email"]}
    students = students_in_class(body.class_name)
    if not students:
        raise HTTPException(404, f"No students have signed up in class '{body.class_name}'.")
    out = []
    for s in students:
        totals = empty_topic_counts()
        for a in DB["attempts"]:
            if a["student"] == s["email"] and a.get("test_id") in my_tests:
                add_topic_counts(totals, a["topics"])
        weak = [t for t in topic_list(totals) if t["status"] == "weak"]
        if weak:
            out.append({"email": s["email"], "name": s["name"],
                        "weak_topics": ", ".join(f"{t['topic']} ({t['accuracy']}%)" for t in weak)})
    if not out:
        return {"students": len(students), "reminded": 0, "emailed": False, "automation_configured": bool(N8N_REMINDER_URL),
                "message": "No student has weak topics yet in your tests."}
    emailed = await notify_n8n({"event": "revision_reminder", "class_name": body.class_name, "teacher": user["name"], "students": out}, N8N_REMINDER_URL)
    return {"students": len(students), "reminded": len(out), "emailed": emailed, "automation_configured": bool(N8N_REMINDER_URL)}


# =====================================================================
# 6. Saved notes and the Study Companion
# =====================================================================

class NoteBody(BaseModel):
    title: str = Field(min_length=1, max_length=120)
    text: str = Field(min_length=20, max_length=200000)


@app.get("/me/notes")
def my_notes(user: dict = Depends(current_user)):
    mine = DB["notes"].get(user["email"], {})
    notes = [{"note_id": note_id, "title": n["title"], "characters": len(n["text"]), "created": n["created"]}
             for note_id, n in reversed(list(mine.items()))]
    return {"notes": notes}


@app.post("/me/notes")
def add_note(body: NoteBody, user: dict = Depends(current_user)):
    nid = new_id(8)
    DB["notes"].setdefault(user["email"], {})[nid] = {"title": body.title.strip(), "text": body.text, "created": now()}
    save()
    return {"note_id": nid}


@app.delete("/me/notes/{nid}")
def delete_note(nid: str, user: dict = Depends(current_user)):
    if DB["notes"].get(user["email"], {}).pop(nid, None) is None:
        raise HTTPException(404, "Note not found.")
    save()
    return {"status": "deleted"}


class AskBody(BaseModel):
    question: str = Field(min_length=3, max_length=500)
    lang: Lang = "en"


@app.post("/companion/ask")
def companion_ask(body: AskBody, user: dict = Depends(current_user)):
    """Answer a question from the student's own saved notes (BM25 search + grounded AI answer)."""
    docs = list(DB["notes"].get(user["email"], {}).values())
    if not docs:
        raise HTTPException(400, "Save some notes first, then ask questions about them.")
    if body.lang != "en" and not quizgen.llm_enabled():
        raise HTTPException(400, "Answers in Kannada and Hindi need the AI (LLM_API_KEY or OLLAMA_MODEL). Choose English for now.")
    passages = quizgen.retrieve(body.question, docs)
    text, mode = quizgen.answer(body.question, passages, body.lang)
    if not passages:
        return {"answer": "I could not find this in your saved notes. Try different words or add notes on this topic.", "mode": "none", "sources": []}
    return {"answer": text, "mode": mode, "sources": passages}


# =====================================================================
# 7. Courses: a subject PDF -> 4 parts + a final assessment + a report
#    Each part has a short check (3 questions); the rest of each part's questions
#    form Part 5, the final assessment. Parts unlock one after another.
# =====================================================================
class CourseBody(BaseModel):
    subject: str = Field(min_length=1, max_length=120)
    material_text: str = Field(min_length=200, max_length=200000)
    lang: Lang = "en"


def _grade(percent: int) -> str:
    for lowest, grade in ((90, "A+"), (80, "A"), (70, "B"), (60, "C"), (50, "D")):
        if percent >= lowest:
            return grade
    return "F"


def _course_or_404(cid: str, user: dict) -> dict:
    c = DB["courses"].get(cid)
    if not c or c["owner"] != user["email"]:
        raise HTTPException(404, "Course not found.")
    return c


def _latest(user_email: str, quiz_id: str):
    """The student's most recent attempt at this quiz, or None."""
    hits = [a for a in DB["attempts"] if a["student"] == user_email and a["quiz_id"] == quiz_id]
    return hits[-1] if hits else None


def _course_state(cid: str, c: dict, email: str) -> dict:
    """The course as the student sees it: which parts are unlocked/done, scores and progress (out of 5)."""
    parts, prev_done = [], True
    for i, p in enumerate(c["parts"]):
        a = _latest(email, p["quiz_id"])
        parts.append({
            "index": i + 1, "title": p["title"], "key_terms": p["key_terms"], "text": p["text"],
            "quiz_id": p["quiz_id"], "unlocked": prev_done, "done": bool(a),
            "check_percent": round(100 * a["score"] / a["total"]) if a else None,
        })
        prev_done = bool(a)
    fa = _latest(email, c["final_quiz_id"])
    return {
        "course_id": cid, "subject": c["subject"], "lang": c["lang"], "created": c["created"], "source": c["source"],
        "parts": parts,
        "final": {"quiz_id": c["final_quiz_id"], "unlocked": all(p["done"] for p in parts), "done": bool(fa),
                  "percent": round(100 * fa["score"] / fa["total"]) if fa else None,
                  "questions": len(DB["quizzes"][c["final_quiz_id"]]["questions"])},
        "progress": sum(p["done"] for p in parts) + (1 if fa else 0),  # out of 5
    }


@app.post("/courses")
def create_course(body: CourseBody, user: dict = Depends(require("student"))):
    if body.lang != "en" and not quizgen.llm_enabled():
        raise HTTPException(400, "Courses in Kannada and Hindi need the AI (LLM_API_KEY or OLLAMA_MODEL). Choose English for now.")
    try:
        chunks = quizgen.split_parts(body.material_text, 4)
    except quizgen.NotEnoughMaterial as e:
        raise HTTPException(422, str(e))
    cid = new_id(10)
    parts, final_qs, sources = [], [], set()
    # build the 4 parts' questions at the same time (4 AI calls in parallel instead of one after another)
    with ThreadPoolExecutor(max_workers=4) as pool:
        results = list(pool.map(lambda ch: quizgen.part_questions(ch["title"], ch["text"], 6, body.lang, body.subject), chunks))
    for i, ch in enumerate(chunks):
        qs, src = results[i]
        if len(qs) < 2:
            raise HTTPException(422, f"Part {i + 1} ({ch['title']}) has too little text to make questions. Upload a longer PDF.")
        sources.add(src)
        for q in qs:
            q["part"] = i + 1
        check, rest = qs[:3], qs[3:]                          # 3 questions for the part's check
        final_part = rest if len(rest) >= 2 else qs[-2:]      # the rest go to the final (reuse 2 if the part is short)
        qid = new_id(10)
        DB["quizzes"][qid] = {"subject": f"{body.subject.strip()} - Part {i + 1}", "questions": check, "source": src,
                              "owner": user["email"], "created": now(), "course_id": cid, "kind": "part"}
        parts.append({**ch, "quiz_id": qid})
        for q in final_part:
            final_qs.append({**q, "id": f"f{len(final_qs) + 1}"})
    fid = new_id(10)
    DB["quizzes"][fid] = {"subject": f"{body.subject.strip()} - Final assessment", "questions": final_qs,
                          "source": "ai" if "ai" in sources else sorted(sources)[0], "owner": user["email"],
                          "created": now(), "course_id": cid, "kind": "final"}
    DB["courses"][cid] = {"owner": user["email"], "subject": body.subject.strip(), "lang": body.lang, "parts": parts,
                          "final_quiz_id": fid, "created": now(), "source": DB["quizzes"][fid]["source"]}
    save()
    return _course_state(cid, DB["courses"][cid], user["email"])


@app.get("/courses")
def list_courses(user: dict = Depends(require("student"))):
    out = []
    for cid, c in reversed(list(DB["courses"].items())):
        if c["owner"] == user["email"]:
            st = _course_state(cid, c, user["email"])
            out.append({"course_id": cid, "subject": c["subject"], "created": c["created"], "progress": st["progress"],
                        "final_percent": st["final"]["percent"], "parts": [p["title"] for p in st["parts"]]})
    return {"courses": out}


@app.get("/courses/{cid}")
def get_course(cid: str, user: dict = Depends(require("student"))):
    return _course_state(cid, _course_or_404(cid, user), user["email"])


@app.delete("/courses/{cid}")
def delete_course(cid: str, user: dict = Depends(require("student"))):
    c = _course_or_404(cid, user)
    DB["courses"].pop(cid)
    for qid in [p["quiz_id"] for p in c["parts"]] + [c["final_quiz_id"]]:
        DB["quizzes"].pop(qid, None)
    DB["attempts"] = [a for a in DB["attempts"] if a.get("course_id") != cid]
    save()
    return {"status": "deleted"}


@app.get("/courses/{cid}/report")
def course_report(cid: str, user: dict = Depends(require("student"))):
    """Per-part score = 40% part check + 60% that part's questions in the final; overall the same way."""
    c = _course_or_404(cid, user)
    st = _course_state(cid, c, user["email"])
    fa = _latest(user["email"], c["final_quiz_id"])
    if not fa:
        raise HTTPException(409, "Finish Part 5 (final assessment) to see the subject report.")
    rows = []
    for p in st["parts"]:
        ft = fa["topics"].get(p["title"], {"correct": 0, "total": 0})
        final_pct = round(100 * ft["correct"] / ft["total"]) if ft["total"] else None
        check = p["check_percent"] or 0
        score = round(0.4 * check + 0.6 * final_pct) if final_pct is not None else check
        rows.append({"index": p["index"], "title": p["title"], "check_percent": check, "final_percent": final_pct,
                     "score": score, "status": "strong" if score >= 75 else "ok" if score >= 60 else "weak",
                     "key_terms": p["key_terms"]})
    checks_avg = round(sum(r["check_percent"] for r in rows) / len(rows))
    final_pct = round(100 * fa["score"] / fa["total"])
    overall = round(0.4 * checks_avg + 0.6 * final_pct)
    best = max(rows, key=lambda r: r["score"])
    worst = min(rows, key=lambda r: r["score"])
    recs = []
    for r in sorted(rows, key=lambda r: r["score"]):
        if r["score"] < 60:
            recs.append(f"Revise Part {r['index']}: {r['title']} — focus on {', '.join(r['key_terms'][:3]) or 'its key ideas'}, then retake its check.")
        elif r["score"] < 75:
            recs.append(f"Quick review of Part {r['index']}: {r['title']} to make it strong.")
    if not recs:
        recs.append("Great work — every part is strong. Try a mock interview on this subject to test your recall out loud.")
    return {
        "course_id": cid, "subject": c["subject"], "parts": rows,
        "checks_average": checks_avg, "final_percent": final_pct, "final_score": fa["score"], "final_total": fa["total"],
        "overall_percent": overall, "grade": _grade(overall),
        "strongest": {"index": best["index"], "title": best["title"], "score": best["score"]},
        "weakest": {"index": worst["index"], "title": worst["title"], "score": worst["score"]},
        "recommendations": recs, "formula": "Overall = 40% part checks + 60% final assessment",
    }


# =====================================================================
# 8. Weekly AI quizzes
#    The teacher uploads notes once; they are split into one part per week, and a
#    background task releases that week's quiz at the chosen day and time.
# =====================================================================
IST = timezone(timedelta(minutes=int(os.getenv("TZ_OFFSET_MINUTES", "330"))))  # India time by default
DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]


class ScheduleBody(BaseModel):
    title: str = Field(min_length=1, max_length=120)
    class_name: str = Field(min_length=1, max_length=60)
    material_text: str = Field(min_length=200, max_length=200000)
    weeks: int = Field(4, ge=1, le=12)
    weekday: int = Field(0, ge=0, le=6)          # 0 = Monday
    time: str = Field("09:00", pattern=r"^\d{2}:\d{2}$")  # India time
    num_questions: int = Field(6, ge=3, le=15)
    lang: Lang = "en"
    start_now: bool = False                       # True = make Week 1 immediately


def _next_slot(weekday: int, hhmm: str, after: datetime) -> datetime:
    """The next time it is `weekday` at `hhmm` (India time) after `after`, in UTC."""
    hour, minute = (int(x) for x in hhmm.split(":"))
    local = after.astimezone(IST)
    days_ahead = (weekday - local.weekday()) % 7
    slot = local.replace(hour=hour, minute=minute, second=0, microsecond=0) + timedelta(days=days_ahead)
    if slot <= local:
        slot += timedelta(days=7)
    return slot.astimezone(timezone.utc)


def _my_schedule(sid: str, user: dict) -> dict:
    sc = DB["schedules"].get(sid)
    if not sc or sc["teacher"] != user["email"]:
        raise HTTPException(404, "Schedule not found.")
    return sc


def _schedule_view(sid: str, sc: dict) -> dict:
    return {
        "schedule_id": sid, "title": sc["title"], "class_name": sc["class_name"], "weeks": len(sc["parts"]),
        "weekday": sc["weekday"], "day": DAYS[sc["weekday"]], "time": sc["time"], "num_questions": sc["num_questions"],
        "lang": sc["lang"], "status": sc["status"], "released": sc["next_week"] - 1, "next_run": sc.get("next_run"),
        "parts": [{"week": i + 1, "title": p["title"]} for i, p in enumerate(sc["parts"])],
        "tests": [{"week": w["week"], "test_id": w["test_id"], "title": DB["tests"].get(w["test_id"], {}).get("title", "(deleted)")}
                  for w in sc.get("released_tests", [])],
        "last_error": sc.get("last_error"),
    }


async def _release_week(sid: str) -> dict:
    """Generate this week's quiz from this week's part of the notes, publish it to the class and email students."""
    sc = DB["schedules"][sid]
    k = sc["next_week"]
    if k > len(sc["parts"]):
        sc["status"] = "done"
        save()
        raise HTTPException(409, "All weeks of this schedule have already been released.")
    part = sc["parts"][k - 1]
    teacher = DB["users"].get(sc["teacher"], {"email": sc["teacher"], "name": "Your teacher"})
    try:
        qs, source = await asyncio.to_thread(quizgen.part_questions, part["title"], part["text"], sc["num_questions"], sc["lang"], sc["title"])
        if len(qs) < 2:
            raise quizgen.NotEnoughMaterial("Not enough text in this week's notes.")
    except Exception as e:
        sc["last_error"] = f"Week {k}: {e}"
        save()
        raise HTTPException(422, sc["last_error"])
    qid = new_id(10)
    DB["quizzes"][qid] = {"subject": sc["title"], "questions": qs, "source": source, "owner": sc["teacher"], "created": now()}
    tid = new_id(8)
    due = (datetime.now(IST) + timedelta(days=7)).date().isoformat()
    DB["tests"][tid] = {"title": f"{sc['title']} - Week {k}: {part['title']}", "quiz_id": qid, "class_name": sc["class_name"],
                        "due_date": due, "teacher": sc["teacher"], "created": now(), "status": "draft",
                        "schedule_id": sid, "week": k}
    sc.setdefault("released_tests", []).append({"week": k, "test_id": tid})
    sc["next_week"] = k + 1
    sc["last_error"] = None
    if sc["next_week"] > len(sc["parts"]):
        sc["status"], sc["next_run"] = "done", None
    else:
        sc["next_run"] = _next_slot(sc["weekday"], sc["time"], datetime.now(timezone.utc)).isoformat()
    save()
    return await _publish(tid, teacher)


async def _scheduler_loop():
    """Checks every minute for weekly quizzes that are due."""
    while True:
        await asyncio.sleep(60)
        for sid, sc in list(DB["schedules"].items()):
            if sc["status"] == "active" and sc.get("next_run") and sc["next_run"] <= now():
                try:
                    await _release_week(sid)
                    print(f"[weekly] released {sc['title']} week {sc['next_week'] - 1}", flush=True)
                except Exception as e:
                    # try again in an hour instead of every minute
                    sc["next_run"] = (datetime.now(timezone.utc) + timedelta(hours=1)).isoformat()
                    save()
                    print(f"[weekly] {sc['title']}: {e}", flush=True)


@app.on_event("startup")
async def _start_scheduler():
    asyncio.create_task(_scheduler_loop())


@app.post("/teacher/schedules")
async def create_schedule(body: ScheduleBody, user: dict = Depends(require("teacher"))):
    if body.lang != "en" and not quizgen.llm_enabled():
        raise HTTPException(400, "Quizzes in Kannada and Hindi need the AI (LLM_API_KEY or OLLAMA_MODEL). Choose English for now.")
    try:
        parts = quizgen.split_parts(body.material_text, body.weeks)
    except quizgen.NotEnoughMaterial:
        raise HTTPException(422, f"The notes are too short for {body.weeks} weeks. Upload more notes or choose fewer weeks.")
    sid = new_id(8)
    DB["schedules"][sid] = {
        "teacher": user["email"], "title": body.title.strip(), "class_name": tidy(body.class_name),
        "parts": parts, "weekday": body.weekday, "time": body.time, "num_questions": body.num_questions, "lang": body.lang,
        "status": "active", "next_week": 1, "created": now(), "released_tests": [],
        "next_run": _next_slot(body.weekday, body.time, datetime.now(timezone.utc)).isoformat(),
    }
    save()
    first = None
    if body.start_now:
        first = await _release_week(sid)
    return {**_schedule_view(sid, DB["schedules"][sid]), "first_release": first}


@app.get("/teacher/schedules")
def list_schedules(user: dict = Depends(require("teacher"))):
    mine = [_schedule_view(sid, sc) for sid, sc in reversed(list(DB["schedules"].items())) if sc["teacher"] == user["email"]]
    return {"schedules": mine}


@app.post("/teacher/schedules/{sid}/run")
async def run_schedule_now(sid: str, user: dict = Depends(require("teacher"))):
    _my_schedule(sid, user)
    r = await _release_week(sid)
    return {**r, "schedule": _schedule_view(sid, DB["schedules"][sid])}


@app.post("/teacher/schedules/{sid}/pause")
def pause_schedule(sid: str, user: dict = Depends(require("teacher"))):
    sc = _my_schedule(sid, user)
    if sc["status"] == "active":
        sc["status"] = "paused"
    elif sc["status"] == "paused":
        sc["status"] = "active"
        sc["next_run"] = _next_slot(sc["weekday"], sc["time"], datetime.now(timezone.utc)).isoformat()
    save()
    return _schedule_view(sid, sc)


@app.delete("/teacher/schedules/{sid}")
def delete_schedule(sid: str, user: dict = Depends(require("teacher"))):
    _my_schedule(sid, user)
    DB["schedules"].pop(sid)  # quizzes already released stay as normal tests
    save()
    return {"status": "deleted"}


# =====================================================================
# 9. Class notes for students
#    Notes shared by their teachers, plus weekly-quiz notes. Practice on them stays private.
# =====================================================================
def _class_schedule(sid: str, user: dict) -> dict:
    sc = DB["schedules"].get(sid) or DB["materials"].get(sid)
    if not sc or norm(sc["class_name"]) != norm(user.get("class_name")):
        raise HTTPException(404, "These notes are not shared with your class.")
    return sc


def _shared_notes_view(notes_id: str, item: dict, kind: str) -> dict:
    """One set of class notes for the student page. kind: 'notes' (subject notes) or 'weekly' (weekly-quiz notes)."""
    weekly = kind == "weekly"
    return {
        "notes_id": notes_id,
        "kind": kind,
        "title": item["title"],
        "teacher": DB["users"].get(item["teacher"], {}).get("name", ""),
        "weeks": len(item["parts"]),
        "released": item["next_week"] - 1 if weekly else 0,
        "status": item["status"] if weekly else "notes",
        "next_quiz": item.get("next_run") if weekly and item["status"] == "active" else None,
        "day": DAYS[item["weekday"]] if weekly else "",
        "time": item["time"] if weekly else "",
        "created": item["created"],
        "parts": [{"week": i + 1, "title": p["title"], "key_terms": p["key_terms"], "text": p["text"]}
                  for i, p in enumerate(item["parts"])],
    }


@app.get("/me/class-notes")
def class_notes(user: dict = Depends(require("student"))):
    my_class = norm(user.get("class_name"))
    out = []
    for mid, m in reversed(list(DB["materials"].items())):
        if norm(m["class_name"]) == my_class:
            out.append(_shared_notes_view(mid, m, "notes"))
    for sid, sc in reversed(list(DB["schedules"].items())):
        if norm(sc["class_name"]) == my_class:
            out.append(_shared_notes_view(sid, sc, "weekly"))
    return {"notes": out}


class ClassQuizBody(BaseModel):
    week: Optional[int] = None   # None = all weeks
    num_questions: int = Field(6, ge=3, le=15)
    lang: Lang = "en"


@app.post("/me/class-notes/{sid}/quiz")
def class_notes_quiz(sid: str, body: ClassQuizBody, user: dict = Depends(require("student"))):
    """A private AI practice quiz from the teacher's notes. Never shown to the teacher."""
    sc = _class_schedule(sid, user)
    if body.week is not None and not 1 <= body.week <= len(sc["parts"]):
        raise HTTPException(400, "No such part.")
    unit = "Week" if sid in DB["schedules"] else "Part"
    text = sc["parts"][body.week - 1]["text"] if body.week else "\n\n".join(p["text"] for p in sc["parts"])
    label = f"{sc['title']} - {unit} {body.week} practice" if body.week else f"{sc['title']} - practice"
    qid = _make_quiz(label, text, body.num_questions, user["email"], body.lang)
    save()
    return _public_quiz(qid)


# =====================================================================
# 10. Viva and interview: the free voice examiner
#    Used when ElevenLabs is unavailable. The browser speaks and listens; the AI is the examiner.
# =====================================================================
class InterviewTurn(BaseModel):
    role: Literal["interviewer", "student"]
    text: str = Field(max_length=4000)


class InterviewBody(BaseModel):
    subject: str = Field("", max_length=120)
    weak_topics: str = Field("", max_length=600)
    lang: Lang = "en"
    mode: Literal["viva", "interview"] = "viva"
    level: int = Field(1, ge=1, le=3)
    context: str = Field("", max_length=4000)
    role: str = Field("", max_length=120)
    history: List[InterviewTurn] = Field(default_factory=list, max_length=60)


LEVELS = {
    1: "LEVEL 1 - BASIC: clear, direct questions on fundamentals and definitions; one idea per question; be encouraging.",
    2: "LEVEL 2 - INTERMEDIATE: 'why' and 'how' questions, comparisons, applying concepts to a small example; ask ONE follow-up when an answer is shallow.",
    3: ("LEVEL 3 - ADVANCED (tough): twisted and tricky questions, edge cases, 'what if' scenarios, questions that combine two or more concepts, "
        "design/trade-off questions; challenge the student's answer with a counter-question ('are you sure? what happens if...'); "
        "probe for depth until they reach their limit. Stay polite, never rude."),
}


# How the examiner judges every answer (used by the spoken examiner and the written review)
JUDGING_RULES = (
    "Judge every answer carefully against the notes / resume and correct technical knowledge:\n"
    "- CORRECT: say so in a few words and add one detail they missed, if any.\n"
    "- PARTLY CORRECT: say exactly which part is right, then which part is wrong or missing, and give the correct point.\n"
    "- WRONG: say clearly that it is not right (kindly), then give the correct answer in one sentence.\n"
    "- 'I don't know' or no real answer: give the correct answer in one sentence and move on.\n"
    "Never call a wrong or incomplete answer correct just to be nice.\n"
)


def questions_for_level(level: int) -> int:
    return 5 if level < 3 else 6


def interview_prompt(body, user_name: str, asked: int) -> str:
    """Instructions for the AI examiner: who it is, what to ask from, the level, and what to do this turn."""
    lang = quizgen.LANGS.get(body.lang, "English")
    total = questions_for_level(body.level)
    if body.mode == "viva":
        who = (f"You are the ClassMind viva examiner running a spoken viva (oral exam) for an Indian engineering student named {user_name}"
               f"{' on ' + body.subject if body.subject else ''}. Ask ONLY about what is in these notes:\n{body.context or '(no notes given: use the core topics of the subject)'}\n"
               f"Weak topics from the student's quizzes (focus on them if they appear in the notes): {body.weak_topics or 'none'}.")
    else:
        who = (f"You are an experienced technical interviewer at a top company interviewing {user_name}"
               f"{' for the role of ' + body.role if body.role else ''}. Base your questions on this resume brief:\n{body.context}\n"
               "Mix: questions about their projects (what, why that tech, challenges, what they would change), the skills they list, "
               "and problem-solving. Test whether the claims on the resume are real.")
    # what to do in this turn
    if asked == 0 and not body.history:
        step = "This is the start: greet the candidate by name in one sentence, say what this session is, then ask question 1.\n"
    elif asked < total:
        step = "Continue: react to the last answer, then ask the next question.\n"
    else:
        session = "viva" if body.mode == "viva" else "interview"
        step = (f"The candidate has answered question {total}: react briefly, then give final feedback: an overall score out of 10, two strengths, "
                f"the two areas to improve first, one tip for a real {session}, then thank them and say goodbye. Set finished to true.\n")

    return (
        f"{who}\n{LEVELS[body.level]}\n"
        f"Speak ONLY in {lang} (keep technical terms in English). {total} questions in total, ONE at a time.\n"
        + JUDGING_RULES +
        "Keep every turn short and spoken: no lists, no markdown, no emojis.\n"
        f"Questions asked so far: {asked}.\n"
        + step
    )


@app.post("/interview/turn")
def interview_turn(body: InterviewBody, user: dict = Depends(require("student"))):
    """One turn of the spoken viva. The browser does the speaking and listening; Gemini (or local Ollama) is the examiner."""
    if not quizgen.llm_enabled():
        raise HTTPException(503, "The free interview needs the AI (Gemini, a second cloud AI or Ollama) on the server.")
    asked = sum(1 for t in body.history if t.role == "interviewer")
    total = questions_for_level(body.level)
    convo = "\n".join(f"{'Interviewer' if t.role == 'interviewer' else 'Candidate'}: {t.text}" for t in body.history[-24:])
    prompt = (interview_prompt(body, user["name"], asked)
              + f"\nConversation so far:\n{convo or '(none)'}\n\n"
              'Return JSON only: {"say": "what you say aloud", "finished": true|false, "score_out_of_10": number or null, '
              '"strengths": [strings], "revise_topics": [strings]}')
    raw = quizgen.llm(prompt, json_mode=True)
    try:
        out = json.loads(raw) if raw else None
        if isinstance(out, list):
            out = out[0]
        say = str(out["say"]).strip()
    except Exception:
        raise HTTPException(503, "The AI examiner is busy right now. Wait a few seconds and press Try again.")
    finished = bool(out.get("finished")) and asked >= total
    score = out.get("score_out_of_10")
    return {
        "say": say, "finished": finished, "question_number": min(asked + (0 if finished else 1), total), "total": total,
        "score_out_of_10": score if finished and isinstance(score, (int, float)) else None,
        "strengths": [str(x) for x in (out.get("strengths") or [])][:3] if finished else [],
        "revise_topics": [str(x) for x in (out.get("revise_topics") or [])][:3] if finished else [],
        "engine": "gemini" if quizgen.gemini_ready() else "local",
    }


def _lagged(items) -> list:
    """'Where you lagged': [{area, issue, fix}] cleaned up."""
    out = []
    for item in items or []:
        if isinstance(item, dict) and (item.get("area") or item.get("issue")):
            out.append({"area": str(item.get("area") or "")[:120], "issue": str(item.get("issue") or "")[:400],
                        "fix": str(item.get("fix") or "")[:400]})
    return out[:8]


def _save_interview(user: dict, mode: str, level: int, subject: str, review: dict, voice: str) -> str:
    """Keep the report in the student's history (newest 50)."""
    iid = new_id(10)
    DB["interviews"][iid] = {"student": user["email"], "mode": mode, "level": level, "subject": (subject or "")[:120],
                             "voice": voice, "created": now(), "review": review}
    mine = sorted((k for k, v in DB["interviews"].items() if v["student"] == user["email"]),
                  key=lambda k: DB["interviews"][k]["created"])
    for old in mine[:-50]:
        DB["interviews"].pop(old, None)
    save()
    return iid


@app.post("/interview/review")
def interview_review(body: InterviewBody, user: dict = Depends(require("student"))):
    """Written report of a finished (or stopped) viva / interview: every question with the student's answer,
    a verdict (correct / partly correct / wrong), marks, what was right, what was missing, the model answer,
    plus an overall score out of 10."""
    if not quizgen.llm_enabled():
        raise HTTPException(503, "The review needs the AI (Gemini, a second cloud AI or Ollama) on the server.")

    # pair each examiner question with the student's reply that follows it
    pairs = []
    for i, turn in enumerate(body.history):
        if turn.role != "interviewer":
            continue
        reply = body.history[i + 1].text if i + 1 < len(body.history) and body.history[i + 1].role == "student" else ""
        if reply.strip():
            pairs.append((turn.text, reply))
    if not pairs:
        raise HTTPException(400, "Answer at least one question to get a review.")

    session = "viva" if body.mode == "viva" else "job interview"
    source = (f"Notes the viva was based on:\n{body.context}" if body.mode == "viva" and body.context
              else f"Resume brief:\n{body.context}" if body.context else "")
    transcript = "\n\n".join(f"Q{n}. Examiner said: {q}\nStudent answered: {a}" for n, (q, a) in enumerate(pairs, 1))
    prompt = (
        f"You are a strict but fair examiner writing the written review of a {session}"
        f"{' on ' + body.subject if body.subject else ''}{' for the role ' + body.role if body.role else ''} at level {body.level} of 3.\n"
        f"{source}\n\n"
        "Each examiner turn may start with a reaction to the previous answer; the QUESTION is the last question in it.\n"
        + JUDGING_RULES +
        "Marks per question out of 10: correct and complete 9-10, correct but shallow 7-8, partly correct 4-6, mostly wrong 1-3, no answer or wrong 0. "
        "The model answer must be correct and short (2-3 sentences); for a viva, base it on the notes.\n"
        f"Write in {quizgen.LANGS.get(body.lang, 'English')} (technical terms in English).\n\n"
        f"{transcript}\n\n"
        'Return JSON only: {"questions": [{"question": str, "your_answer": str (short summary of what the student said), '
        '"verdict": "correct" | "partly correct" | "wrong", "marks": 0-10, "what_was_right": str, "what_was_missing": str, '
        '"model_answer": str}], "overall_score": 0-10, "strengths": [2 strings], '
        '"lagged": [{"area": str (the concept or skill), "issue": str (what exactly went wrong), "fix": str (what to study or practise)}], '
        '"improve": [2-3 strings], "summary": str}\n'
        "In 'lagged' list every concept where the student lost marks (wrong, partly correct, shallow, or unclear), most important first."
    )
    raw = quizgen.llm(prompt, json_mode=True)
    try:
        out = json.loads(raw) if raw else None
        items = out["questions"]
    except Exception:
        raise HTTPException(503, "The AI is busy right now. Wait a few seconds and press Get review again.")

    questions = []
    for item, (question, answer) in zip(items, pairs):
        verdict = str(item.get("verdict", "")).lower()
        verdict = "partly correct" if "part" in verdict else "correct" if verdict.startswith("correct") else "wrong"
        try:
            marks = max(0, min(10, round(float(item.get("marks", 0)))))
        except (TypeError, ValueError):
            marks = 0
        questions.append({
            "question": str(item.get("question") or question)[:400],
            "your_answer": str(item.get("your_answer") or answer)[:400],
            "verdict": verdict, "marks": marks,
            "what_was_right": str(item.get("what_was_right") or "")[:400],
            "what_was_missing": str(item.get("what_was_missing") or "")[:400],
            "model_answer": str(item.get("model_answer") or "")[:600],
        })
    # the overall score is the average of the marks, so it always matches the per-question table
    overall = round(sum(q["marks"] for q in questions) / len(questions), 1) if questions else 0
    review = {
        "mode": body.mode, "level": body.level, "answered": len(questions),
        "total": questions_for_level(body.level), "overall_score": overall,
        "correct": sum(q["verdict"] == "correct" for q in questions),
        "partly": sum(q["verdict"] == "partly correct" for q in questions),
        "wrong": sum(q["verdict"] == "wrong" for q in questions),
        "questions": questions,
        "strengths": [str(x) for x in (out.get("strengths") or [])][:3],
        "lagged": _lagged(out.get("lagged")),
        "improve": [str(x) for x in (out.get("improve") or [])][:3],
        "summary": str(out.get("summary") or "")[:600],
    }
    _save_interview(user, body.mode, body.level, body.subject or body.role, review, "free")
    return review


class SavedReview(BaseModel):
    mode: Literal["viva", "interview"] = "viva"
    level: int = Field(1, ge=1, le=3)
    subject: str = Field("", max_length=120)
    review: dict


@app.post("/interview/history")
def save_review(body: SavedReview, user: dict = Depends(require("student"))):
    """Save the report the ElevenLabs examiner showed (premium voice)."""
    if len(json.dumps(body.review)) > 60000:
        raise HTTPException(413, "Report too large.")
    return {"id": _save_interview(user, body.mode, body.level, body.subject, body.review, "premium")}


@app.get("/interview/history")
def review_history(user: dict = Depends(require("student"))):
    """The student's past viva / interview reports, newest first."""
    mine = [(k, v) for k, v in DB["interviews"].items() if v["student"] == user["email"]]
    mine.sort(key=lambda kv: kv[1]["created"], reverse=True)
    return {"history": [{"id": k, "mode": v["mode"], "level": v["level"], "subject": v["subject"], "voice": v.get("voice", ""),
                         "created": v["created"], "review": v["review"]} for k, v in mine]}


@app.delete("/interview/history/{iid}")
def delete_review(iid: str, user: dict = Depends(require("student"))):
    item = DB["interviews"].get(iid)
    if not item or item["student"] != user["email"]:
        raise HTTPException(404, "Not found.")
    DB["interviews"].pop(iid)
    save()
    return {"status": "deleted"}


@app.delete("/interview/history")
def clear_review_history(user: dict = Depends(require("student"))):
    mine = [k for k, v in DB["interviews"].items() if v["student"] == user["email"]]
    for k in mine:
        DB["interviews"].pop(k)
    save()
    return {"removed": len(mine)}


# =====================================================================
# 11. Subject notes shared by teachers
# =====================================================================
class MaterialBody(BaseModel):
    title: str = Field(min_length=1, max_length=120)
    class_name: str = Field(min_length=1, max_length=60)
    material_text: str = Field(min_length=50, max_length=200000)


def _split_for_reading(text: str) -> list:
    """Split shared notes into readable parts (about 2,500 characters each, at most 8)."""
    n = max(1, min(8, len(quizgen.strip_images(text)) // 2500))
    while n >= 1:
        try:
            parts = quizgen.split_parts(text, n)
            if parts:
                return parts
        except quizgen.NotEnoughMaterial:
            pass
        n -= 1
    terms = quizgen.key_terms(text)[:6]
    return [{"title": "Notes", "text": text, "key_terms": terms}]


def _my_material(mid: str, user: dict) -> dict:
    """The teacher's own shared notes, or 404."""
    m = DB["materials"].get(mid)
    if not m or m["teacher"] != user["email"]:
        raise HTTPException(404, "Notes not found.")
    return m


@app.post("/teacher/materials")
def add_material(body: MaterialBody, user: dict = Depends(require("teacher"))):
    """Share notes with a class. Students see them under Class notes, split into readable parts."""
    mid = new_id(8)
    parts = _split_for_reading(body.material_text)
    DB["materials"][mid] = {"teacher": user["email"], "title": body.title.strip(), "class_name": tidy(body.class_name),
                            "text": body.material_text, "parts": parts, "created": now()}
    save()
    return {"material_id": mid, "parts": len(parts), "students": len(students_in_class(body.class_name))}


@app.get("/teacher/materials")
def list_materials(user: dict = Depends(require("teacher"))):
    mine = []
    for mid, m in reversed(list(DB["materials"].items())):
        if m["teacher"] != user["email"]:
            continue
        mine.append({"material_id": mid, "title": m["title"], "class_name": m["class_name"],
                     "parts": [p["title"] for p in m["parts"]], "characters": len(quizgen.strip_images(m["text"])),
                     "figures": m["text"].count("[[img:"), "created": m["created"]})
    return {"materials": mine}


@app.get("/teacher/materials/{mid}")
def get_material(mid: str, user: dict = Depends(require("teacher"))):
    m = _my_material(mid, user)
    return {"material_id": mid, "title": m["title"], "class_name": m["class_name"], "text": m["text"]}


@app.delete("/teacher/materials/{mid}")
def delete_material(mid: str, user: dict = Depends(require("teacher"))):
    _my_material(mid, user)
    DB["materials"].pop(mid)
    save()
    return {"status": "deleted"}


@app.get("/me/notes/{nid}")
def get_my_note(nid: str, user: dict = Depends(current_user)):
    n = DB["notes"].get(user["email"], {}).get(nid)
    if not n:
        raise HTTPException(404, "Note not found.")
    return {"note_id": nid, "title": n["title"], "text": n["text"]}


# ---- Viva and interview: turn notes or a resume into a short brief ----
class PrepareBody(BaseModel):
    mode: Literal["viva", "interview"]
    text: str = Field(min_length=30, max_length=200000)
    subject: str = Field("", max_length=120)
    role: str = Field("", max_length=120)


@app.post("/interview/prepare")
def interview_prepare(body: PrepareBody, user: dict = Depends(require("student"))):
    """Turn notes (viva) or a resume (interview) into a compact brief the interviewer can use."""
    text = quizgen.strip_images(body.text)
    if body.mode == "viva":
        ask = (f"These are a student's study notes{' on ' + body.subject if body.subject else ''}. Write a compact brief for a viva examiner: "
               "the main topics and, under each, the key definitions, facts, formulas, steps and comparisons (as short lines). "
               "Cover the WHOLE notes evenly. Maximum 2,500 characters. Plain text only.")
    else:
        ask = ("This is a candidate's resume. Write a compact brief for a technical interviewer: name, education, skills (grouped), "
               "each project (what it does, tech used, the candidate's role, any numbers), internships/experience, achievements, "
               f"and 3-5 claims worth probing deeply.{' Target role: ' + body.role + '.' if body.role else ''} "
               "Maximum 2,500 characters. Plain text only. Do not invent anything not in the resume.")
    brief = quizgen.llm(f"{ask}\n\n---\n{text[:15000]}") if quizgen.llm_enabled() else None
    if brief:
        brief = re.sub(r"<think>.*?</think>", "", brief, flags=re.S).strip()
    source = "ai" if brief else "text"
    if not brief:  # AI busy: use the start of the text itself
        brief = re.sub(r"\s+", " ", text)[:2500]
    return {"context": brief[:3000], "source": source}


# =====================================================================
# 12. Library: files saved on the server (notes, lab manuals, question papers ...)
#    - A teacher's file shared with a class is seen (and downloaded) by every student of that class,
#      with the teacher's name.
#    - A file without a class is private: only the person who uploaded it sees it.
#    The original file is kept in FILES_DIR (next to DATA_FILE, so on the Railway volume) and its
#    text is kept in the database, so it can be used for quizzes, courses and viva on later logins.
# =====================================================================
FILES_DIR = os.path.join(os.path.dirname(os.path.abspath(DATA_FILE)), "files")
os.makedirs(FILES_DIR, exist_ok=True)

FILE_KINDS = ["Notes", "Lab manual", "Question paper", "Syllabus", "Assignment", "Other"]
READABLE = (".pdf", ".txt", ".md", ".png", ".jpg", ".jpeg", ".webp")              # text can be read from these
ALLOWED = READABLE + (".doc", ".docx", ".ppt", ".pptx", ".xls", ".xlsx", ".zip")  # stored for download only


def _file_view(fid: str, f: dict) -> dict:
    """What the browser sees about a file (no text, no path)."""
    return {
        "file_id": fid, "title": f["title"], "kind": f["kind"], "subject": f.get("subject") or "",
        "class_name": f.get("class_name") or "", "shared": bool(f.get("class_name")),
        "filename": f["filename"], "size": f["size"], "owner_name": f["owner_name"], "owner_role": f["owner_role"],
        "mine": False, "has_text": bool(f.get("text")), "characters": len(quizgen.strip_images(f.get("text") or "")),
        "created": f["created"],
    }


def _can_see(f: dict, user: dict) -> bool:
    if f["owner"] == user["email"]:
        return True
    return user["role"] == "student" and bool(f.get("class_name")) and norm(f["class_name"]) == norm(user.get("class_name"))


def _visible_file(fid: str, user: dict) -> dict:
    f = DB["files"].get(fid)
    if not f or not _can_see(f, user):
        raise HTTPException(404, "File not found.")
    return f


@app.post("/library")
async def upload_file(file: UploadFile = File(...), title: str = Form(""), kind: str = Form("Notes"),
                      subject: str = Form(""), class_name: str = Form(""), user: dict = Depends(current_user)):
    """Save a file in the library. Teachers may share it with a class; students' files are always private."""
    data = await file.read()
    if not data:
        raise HTTPException(400, "The file is empty.")
    if len(data) > MAX_UPLOAD:
        raise HTTPException(413, "File is larger than 25 MB.")
    filename = os.path.basename(file.filename or "file")
    extension = os.path.splitext(filename)[1].lower()
    if extension not in ALLOWED:
        raise HTTPException(400, "Upload a PDF, Word, PowerPoint, Excel, image, text or zip file.")

    # read the text now, so the file can be used by the AI on any later login
    text, figures, scanned = "", 0, 0
    if extension in READABLE:
        try:
            text, figures, scanned = await _extract(filename, data)
        except HTTPException:
            text = ""   # e.g. a scan without AI: still saved, just downloadable only

    fid = new_id(12)
    with open(os.path.join(FILES_DIR, fid + extension), "wb") as out:
        out.write(data)
    shared_class = tidy(class_name) if user["role"] == "teacher" else ""
    DB["files"][fid] = {
        "owner": user["email"], "owner_name": user["name"], "owner_role": user["role"],
        "title": (title.strip() or os.path.splitext(filename)[0])[:120],
        "kind": kind if kind in FILE_KINDS else "Other",
        "subject": subject.strip()[:80], "class_name": shared_class or None,
        "filename": filename, "extension": extension, "size": len(data), "mime": file.content_type or "",
        "text": text[:200000], "created": now(),
    }
    save()

    # a teacher's shared file: email the class through n8n (Sona's "file-shared" workflow)
    students = students_in_class(shared_class) if shared_class else []
    emailed = False
    if students and N8N_FILES_URL:   # (an empty URL would fall back to the test-assigned workflow)
        f = DB["files"][fid]
        emailed = await notify_n8n({
            "event": "file_shared", "file_id": fid, "title": f["title"], "kind": f["kind"], "subject": f["subject"],
            "class_name": shared_class, "teacher": user["name"], "filename": filename, "site_url": SITE_URL,
            "student_emails": [s["email"] for s in students],
        }, N8N_FILES_URL)

    view = _file_view(fid, DB["files"][fid])
    view["mine"] = True
    return {**view, "figures": figures, "scanned_pages": scanned, "text": text[:200000],
            "students": len(students), "emailed": emailed}


@app.get("/library")
def list_files(user: dict = Depends(current_user)):
    """Student: files their teachers shared with their class + their own. Teacher: their own files."""
    files = []
    for fid, f in reversed(list(DB["files"].items())):
        if _can_see(f, user):
            view = _file_view(fid, f)
            view["mine"] = f["owner"] == user["email"]
            files.append(view)
    return {"files": files, "kinds": FILE_KINDS}


@app.get("/library/{fid}/text")
def file_text(fid: str, user: dict = Depends(current_user)):
    """The notes text of a file, to make a quiz, course or viva from it."""
    f = _visible_file(fid, user)
    if not f.get("text"):
        raise HTTPException(422, "No text could be read from this file. Download it to view it.")
    return {"file_id": fid, "title": f["title"], "text": quizgen.clean_notes(f["text"])}


@app.get("/library/{fid}/download")
def download_file(fid: str, user: dict = Depends(current_user)):
    f = _visible_file(fid, user)
    path = os.path.join(FILES_DIR, fid + f["extension"])
    if not os.path.exists(path):
        raise HTTPException(404, "The file is no longer on the server.")
    return FileResponse(path, filename=f["filename"], media_type=f.get("mime") or "application/octet-stream")


@app.delete("/library/{fid}")
def delete_file(fid: str, user: dict = Depends(current_user)):
    f = DB["files"].get(fid)
    if not f or f["owner"] != user["email"]:
        raise HTTPException(404, "File not found.")
    DB["files"].pop(fid)
    save()
    try:
        os.remove(os.path.join(FILES_DIR, fid + f["extension"]))
    except OSError:
        pass
    return {"status": "deleted"}


# =====================================================================
# 13. Health check
# =====================================================================
@app.get("/health")
def health():
    """Is the server up, and what is configured? (open http://<server>:8000/health)"""
    return {
        "status": "ok",
        "users": len(DB["users"]),
        "database": STORE.mode,
        "automation": bool(N8N_WEBHOOK_URL),
        "reminders": bool(N8N_REMINDER_URL),
        "password_reset": bool(N8N_RESET_URL),
        "email_verification": bool(N8N_VERIFY_URL),
        "file_emails": bool(N8N_FILES_URL),
        "ai": quizgen.llm_enabled(),
        "gemini": bool(os.getenv("LLM_API_KEY")),
        "cloud2": os.getenv("CLOUD2_MODEL") if os.getenv("CLOUD2_API_KEY") else False,
        "ollama": os.getenv("OLLAMA_MODEL") or False,
        "files": len(DB["files"]),
    }
