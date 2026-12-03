"""ClassMind backend (FastAPI).

- Real accounts: sign up / sign in with hashed passwords, separate student and teacher roles.
- Every user-specific request needs the login token (Authorization: Bearer <token>).
- Data is saved to a JSON file (DATA_FILE) so it survives restarts. Supabase can replace it later.
- Quizzes are generated from the student's or teacher's own notes (see quizgen.py).
"""
import asyncio
import hashlib
import io
import json
import re
import os
import secrets
import threading
import time
import uuid
from collections import defaultdict
from datetime import date, datetime, timedelta, timezone
from typing import Dict, List, Literal, Optional

import httpx
from dotenv import load_dotenv
from fastapi.responses import FileResponse
from fastapi import Depends, FastAPI, File, Header, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

import quizgen

load_dotenv()

ALLOWED_ORIGINS = [o.strip() for o in os.getenv("ALLOWED_ORIGINS", "http://localhost:3000").split(",") if o.strip()]
N8N_WEBHOOK_URL = os.getenv("N8N_WEBHOOK_URL", "")
N8N_REMINDER_URL = os.getenv("N8N_REMINDER_URL", "")
N8N_RESET_URL = os.getenv("N8N_RESET_URL", "")
N8N_VERIFY_URL = os.getenv("N8N_VERIFY_URL", "")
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

# ---------------- Storage (JSON file) ----------------
_lock = threading.Lock()


def _empty():
    return {"users": {}, "tokens": {}, "quizzes": {}, "tests": {}, "attempts": [], "resets": {}, "notes": {}, "courses": {}, "verifies": {}, "schedules": {}}


def _load():
    try:
        with open(DATA_FILE, encoding="utf-8") as f:
            d = json.load(f)
        for k, v in _empty().items():
            d.setdefault(k, v)
        return d
    except (FileNotFoundError, json.JSONDecodeError):
        return _empty()


DB = _load()


def save():
    with _lock:
        tmp = DATA_FILE + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(DB, f)
        os.replace(tmp, DATA_FILE)


def now():
    return datetime.now(timezone.utc).isoformat()


def norm(s: Optional[str]) -> str:
    return " ".join((s or "").split()).lower()


# ---------------- Auth ----------------
Role = Literal["student", "teacher"]


def hash_pw(password: str, salt: str) -> str:
    return hashlib.pbkdf2_hmac("sha256", password.encode(), salt.encode(), 200_000).hex()


def public_user(u: dict) -> dict:
    return {"email": u["email"], "name": u["name"], "role": u["role"], "class_name": u.get("class_name")}


def current_user(authorization: Optional[str] = Header(None)) -> dict:
    if not authorization or not authorization.lower().startswith("bearer "):
        raise HTTPException(401, "Please sign in.")
    tok = authorization.split(" ", 1)[1].strip()
    entry = DB["tokens"].get(tok)
    if not isinstance(entry, dict) or entry.get("exp", "") < now():
        DB["tokens"].pop(tok, None)
        raise HTTPException(401, "Your session has expired. Please sign in again.")
    user = DB["users"].get(entry["email"])
    if not user:
        raise HTTPException(401, "Your session has expired. Please sign in again.")
    return user


def require(role: str):
    def dep(user: dict = Depends(current_user)):
        if user["role"] != role:
            raise HTTPException(403, f"This page is only for {role}s.")
        return user

    return dep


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
    token = secrets.token_urlsafe(32)
    DB["tokens"][token] = {"email": email, "exp": (datetime.now(timezone.utc) + timedelta(days=SESSION_DAYS)).isoformat()}
    # drop expired sessions
    for t in [t for t, v in DB["tokens"].items() if not isinstance(v, dict) or v.get("exp", "") < now()]:
        DB["tokens"].pop(t, None)
    return token


def _new_code(store: str, email: str) -> str:
    """Create a 6-digit code (stored hashed, valid 15 minutes, 5 tries)."""
    code = f"{secrets.randbelow(10**6):06d}"
    salt = secrets.token_hex(8)
    DB[store][email] = {"salt": salt, "hash": hash_pw(code, salt), "sent": now(),
                        "exp": (datetime.now(timezone.utc) + timedelta(minutes=15)).isoformat(), "tries": 0}
    return code


def _check_code(store: str, email: str, code: str):
    r = DB[store].get(email)
    if not r or r["exp"] < now():
        raise HTTPException(400, "The code has expired. Request a new one.")
    if r["tries"] >= 5:
        DB[store].pop(email, None)
        save()
        raise HTTPException(429, "Too many wrong codes. Request a new one.")
    if not secrets.compare_digest(r["hash"], hash_pw(code.strip(), r["salt"])):
        r["tries"] += 1
        save()
        raise HTTPException(400, f"Wrong code. {5 - r['tries']} tries left.")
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
        "class_name": " ".join((body.class_name or "").split()) or None,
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
        code = f"{secrets.randbelow(10**6):06d}"
        salt = secrets.token_hex(8)
        DB["resets"][email] = {"salt": salt, "hash": hash_pw(code, salt), "exp": (datetime.now(timezone.utc) + timedelta(minutes=15)).isoformat(), "tries": 0}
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
    u["verified"] = True  # the code reached their inbox, so the email is theirs
    for t in [t for t, v in DB["tokens"].items() if isinstance(v, dict) and v.get("email") == email]:
        DB["tokens"].pop(t, None)  # sign out everywhere
    token = _issue_token(email)
    save()
    return {"token": token, "user": public_user(u)}


@app.post("/auth/logout")
def logout(authorization: Optional[str] = Header(None)):
    if authorization and " " in authorization:
        DB["tokens"].pop(authorization.split(" ", 1)[1].strip(), None)
        save()
    return {"status": "ok"}


@app.get("/me")
def me(user: dict = Depends(current_user)):
    return public_user(user)


# ---------------- Notes ----------------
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


def _place_figures(page_text: str, figs: list) -> str:
    """Put each figure right after the paragraph its AI description matches best (else at the end of the page)."""
    if not figs:
        return page_text
    lines = page_text.split("\n")
    after = defaultdict(list)
    for mark, desc in figs:
        best, best_score = len(lines) - 1, 0
        want = set(quizgen._tokens(desc or ""))
        for i, line in enumerate(lines):
            score = len(want & set(quizgen._tokens(line)))
            if score > best_score:
                best, best_score = i, score
        if best_score >= 2:
            while best < len(lines) - 1 and not lines[best].rstrip().endswith((".", ":", "?", "!")):
                best += 1  # finish the sentence before showing the figure
        else:
            best = len(lines) - 1
        after[best].append(mark)
    out = []
    for i, line in enumerate(lines):
        out.append(line)
        out.extend(after.get(i, []))
    return "\n".join(out)


@app.post("/extract-text")
async def extract_text(file: UploadFile = File(...), user: dict = Depends(current_user)):
    """PDF / photo / text -> notes text. Pictures are kept as [[img:id]] markers (shown in the notes),
    the AI describes each diagram so quizzes can use it, and scanned pages / photos are read with the AI (OCR)."""
    data = await file.read()
    if len(data) > 25 * 1024 * 1024:
        raise HTTPException(413, "File is larger than 25 MB.")
    name = (file.filename or "").lower()
    from PIL import Image

    figures, scanned = 0, 0
    if name.endswith(".pdf"):
        try:
            from pypdf import PdfReader
            reader = PdfReader(io.BytesIO(data))
            pages = reader.pages[:200]
        except Exception:
            raise HTTPException(400, "Could not read this PDF.")
        page_texts, page_imgs, seen = [], [], set()
        for page in pages:
            try:
                t = page.extract_text() or ""
            except Exception:
                t = ""
            imgs = []
            try:
                for im in page.images:
                    if len(seen) >= MAX_FIGURES * 2:
                        break
                    saved = _save_image(im.image)
                    if saved and saved[0] not in seen:
                        seen.add(saved[0])
                        imgs.append(saved)
            except Exception:
                pass
            page_texts.append(t)
            page_imgs.append(imgs)
        # pages with (almost) no text but a picture are scans: read them with the AI
        scan_pages = [i for i, t in enumerate(page_texts) if len(t.strip()) < 40 and page_imgs[i]]
        if scan_pages:
            if not quizgen.llm_enabled():
                if not any(len(t.strip()) >= 40 for t in page_texts):
                    raise HTTPException(400, "This PDF is scanned (pictures of pages). Reading scans needs the AI (LLM_API_KEY). Paste the notes as text instead.")
            else:
                for i in scan_pages:
                    txt = await asyncio.to_thread(quizgen.read_pages, [("image/jpeg", b) for _, b in page_imgs[i][:2]])
                    if txt:
                        page_texts[i] = txt
                        page_imgs[i] = page_imgs[i][2:]  # the page itself is now text; keep extra figures
                        scanned += 1
        # figures: describe with the AI (in parallel batches), then place them at the end of their page
        flat = [(pi, iid, b) for pi, imgs in enumerate(page_imgs) for iid, b in imgs][:MAX_FIGURES]
        descs = [""] * len(flat)
        if flat and quizgen.llm_enabled():
            descs = await asyncio.to_thread(quizgen.describe_figures, [("image/jpeg", b) for _, _, b in flat])
        per_page = defaultdict(list)
        for (pi, iid, _), d in zip(flat, descs):
            per_page[pi].append((f"[[img:{iid}]]" + (f" Figure: {d}" if d else ""), d))
        figures = len(flat)
        text = "\n".join(_place_figures(page_texts[i], per_page[i]) for i in range(len(page_texts)))
        if len(quizgen.strip_images(text).strip()) < 50:
            raise HTTPException(400, "This PDF has no readable text. Upload clearer pages or paste the notes as text.")
    elif name.endswith((".png", ".jpg", ".jpeg", ".webp")):
        if not quizgen.llm_enabled():
            raise HTTPException(400, "Reading photos of notes needs the AI (LLM_API_KEY or OLLAMA_MODEL). Paste the notes as text instead.")
        try:
            saved = _save_image(Image.open(io.BytesIO(data)))
        except Exception:
            raise HTTPException(400, "Could not open this image.")
        if not saved:
            raise HTTPException(400, "This image is too small to read.")
        txt = await asyncio.to_thread(quizgen.read_pages, [("image/jpeg", saved[1])])
        if not txt or len(txt.strip()) < 30:
            raise HTTPException(422, "Could not read text from this photo. Try a clearer, well-lit photo.")
        text, scanned, figures = f"[[img:{saved[0]}]]\n{txt}", 1, 1
    elif name.endswith((".txt", ".md")):
        text = data.decode("utf-8", errors="ignore")
    else:
        raise HTTPException(400, "Upload a PDF, a photo (JPG/PNG) or a .txt file.")
    return {"filename": file.filename, "characters": len(quizgen.strip_images(text)), "figures": figures,
            "scanned_pages": scanned, "text": text[:200000]}


# ---------------- Quizzes ----------------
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
        "questions": [{k: v for k, v in x.items() if k != "answer_index"} for x in q["questions"]],
    }


def _make_quiz(subject: str, text: Optional[str], n: int, owner: str, lang: str = "en") -> str:
    try:
        questions, source = quizgen.generate(subject, text, n, lang)
    except quizgen.NotEnoughMaterial as e:
        raise HTTPException(422, str(e))
    qid = uuid.uuid4().hex[:10]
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


def topic_list(stats: dict) -> list:
    out = [
        {"topic": t, "accuracy": round(100 * v["correct"] / v["total"]), "status": "weak" if v["correct"] / v["total"] < 0.6 else "strong"}
        for t, v in stats.items()
        if v["total"]
    ]
    return sorted(out, key=lambda x: x["accuracy"])


@app.post("/submit-attempt")
def submit_attempt(body: SubmitBody, user: dict = Depends(require("student"))):
    quiz = DB["quizzes"].get(body.quiz_id)
    if not quiz:
        raise HTTPException(404, "Quiz not found.")
    correct, stats, review = 0, defaultdict(lambda: {"correct": 0, "total": 0}), []
    for q in quiz["questions"]:
        chosen = body.answers.get(q["id"])
        ok = chosen == q["answer_index"]
        stats[q["topic"]]["total"] += 1
        if ok:
            correct += 1
            stats[q["topic"]]["correct"] += 1
        picked = q["options"][chosen] if chosen is not None and 0 <= chosen < len(q["options"]) else None
        review.append({"text": q["text"], "chosen": picked, "correct": q["options"][q["answer_index"]], "ok": ok, "topic": q["topic"], "image": q.get("image")})
    total = len(quiz["questions"])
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
            {"subject": a["subject"], "quiz_id": a["quiz_id"], "test_id": a.get("test_id"), "score": a["score"], "total": a["total"], "at": a["at"]}
            for a in reversed(mine)
        ],
        "subjects": sorted(
            [{"subject": k, "average": round(100 * v["score"] / v["total"]), "attempts": v["count"]} for k, v in by_subject.items() if v["total"]],
            key=lambda x: -x["attempts"],
        ),
    }


@app.get("/me/gap-report")
def my_gap_report(user: dict = Depends(require("student"))):
    agg = defaultdict(lambda: {"correct": 0, "total": 0})
    for a in DB["attempts"]:
        if a["student"] == user["email"]:
            for t, v in a["topics"].items():
                agg[t]["correct"] += v["correct"]
                agg[t]["total"] += v["total"]
    return {"topics": topic_list(agg)}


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


# ---------------- Teachers ----------------
class AssignBody(BaseModel):
    title: str = Field(min_length=1, max_length=120)
    class_name: str = Field(min_length=1, max_length=60)
    due_date: Optional[str] = None
    material_text: Optional[str] = None
    num_questions: int = 6
    lang: Lang = "en"
    publish: bool = False  # False = draft, teacher reviews questions first


async def notify_n8n(payload: dict, url: str = "") -> bool:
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
    class_name = " ".join(body.class_name.split())
    tid = uuid.uuid4().hex[:8]
    DB["tests"][tid] = {"title": body.title.strip(), "quiz_id": qid, "class_name": class_name,
                        "due_date": body.due_date or None, "teacher": user["email"], "created": now(), "status": "draft"}
    save()
    if body.publish:
        return await _publish(tid, user)
    return {"test_id": tid, "quiz_id": qid, "status": "draft", "students": 0, "emailed": False, "automation_configured": bool(N8N_WEBHOOK_URL)}


async def _publish(tid: str, user: dict):
    t = DB["tests"][tid]
    t["status"] = "published"
    t["published"] = now()
    save()
    emails = [u["email"] for u in DB["users"].values() if u["role"] == "student" and norm(u.get("class_name")) == norm(t["class_name"])]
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
    tests = {tid: t for tid, t in DB["tests"].items() if t["teacher"] == user["email"]}
    rows, agg, per_test = [], defaultdict(lambda: {"correct": 0, "total": 0}), defaultdict(int)
    for a in DB["attempts"]:
        t = tests.get(a.get("test_id") or "")
        if not t:
            continue  # private practice is never shown to teachers
        name = DB["users"].get(a["student"], {}).get("name", a["student"])
        rows.append({"student": name, "test": t["title"], "score": a["score"], "total": a["total"], "at": a["at"]})
        per_test[a["test_id"]] += 1
        for topic, v in a["topics"].items():
            agg[topic]["correct"] += v["correct"]
            agg[topic]["total"] += v["total"]
    avg = round(100 * sum(r["score"] / r["total"] for r in rows) / len(rows)) if rows else 0
    class_sizes = defaultdict(int)
    for u in DB["users"].values():
        if u["role"] == "student":
            class_sizes[norm(u.get("class_name"))] += 1
    return {
        "tests": [
            {"test_id": tid, "title": t["title"], "class_name": t["class_name"], "due_date": t.get("due_date"),
             "status": t.get("status", "published"), "submitted": per_test[tid], "class_size": class_sizes[norm(t["class_name"])]}
            for tid, t in reversed(list(tests.items()))
        ],
        "submissions": len(rows),
        "average": avg,
        "topics": topic_list(agg),
        "results": list(reversed(rows)),
    }


class ReminderBody(BaseModel):
    class_name: str = Field(min_length=1, max_length=60)


@app.post("/send-reminders")
async def send_reminders(body: ReminderBody, user: dict = Depends(require("teacher"))):
    """Email every student of a class their own weak topics (from tests this teacher assigned)."""
    my_tests = {tid for tid, t in DB["tests"].items() if t["teacher"] == user["email"]}
    students = [u for u in DB["users"].values() if u["role"] == "student" and norm(u.get("class_name")) == norm(body.class_name)]
    if not students:
        raise HTTPException(404, f"No students have signed up in class '{body.class_name}'.")
    out = []
    for s in students:
        agg = defaultdict(lambda: {"correct": 0, "total": 0})
        for a in DB["attempts"]:
            if a["student"] == s["email"] and a.get("test_id") in my_tests:
                for t, v in a["topics"].items():
                    agg[t]["correct"] += v["correct"]
                    agg[t]["total"] += v["total"]
        weak = [t for t in topic_list(agg) if t["status"] == "weak"]
        if weak:
            out.append({"email": s["email"], "name": s["name"],
                        "weak_topics": ", ".join(f"{t['topic']} ({t['accuracy']}%)" for t in weak)})
    if not out:
        return {"students": len(students), "reminded": 0, "emailed": False, "automation_configured": bool(N8N_REMINDER_URL),
                "message": "No student has weak topics yet in your tests."}
    emailed = await notify_n8n({"event": "revision_reminder", "class_name": body.class_name, "teacher": user["name"], "students": out}, N8N_REMINDER_URL)
    return {"students": len(students), "reminded": len(out), "emailed": emailed, "automation_configured": bool(N8N_REMINDER_URL)}


class NoteBody(BaseModel):
    title: str = Field(min_length=1, max_length=120)
    text: str = Field(min_length=20, max_length=200000)


@app.get("/me/notes")
def my_notes(user: dict = Depends(current_user)):
    mine = DB["notes"].get(user["email"], {})
    return {"notes": [{"note_id": k, "title": v["title"], "characters": len(v["text"]), "created": v["created"]} for k, v in reversed(list(mine.items()))]}


@app.post("/me/notes")
def add_note(body: NoteBody, user: dict = Depends(current_user)):
    nid = uuid.uuid4().hex[:8]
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


# ---------------- Courses: subject PDF -> 4 parts + final assessment + report ----------------
class CourseBody(BaseModel):
    subject: str = Field(min_length=1, max_length=120)
    material_text: str = Field(min_length=200, max_length=200000)
    lang: Lang = "en"


def _grade(p: int) -> str:
    for cut, g in ((90, "A+"), (80, "A"), (70, "B"), (60, "C"), (50, "D")):
        if p >= cut:
            return g
    return "F"


def _course_or_404(cid: str, user: dict) -> dict:
    c = DB["courses"].get(cid)
    if not c or c["owner"] != user["email"]:
        raise HTTPException(404, "Course not found.")
    return c


def _latest(user_email: str, quiz_id: str):
    hits = [a for a in DB["attempts"] if a["student"] == user_email and a["quiz_id"] == quiz_id]
    return hits[-1] if hits else None


def _course_state(cid: str, c: dict, email: str) -> dict:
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
    cid = uuid.uuid4().hex[:10]
    parts, final_qs, sources = [], [], set()
    # build the 4 parts' questions at the same time (4 AI calls in parallel instead of one after another)
    from concurrent.futures import ThreadPoolExecutor
    with ThreadPoolExecutor(max_workers=4) as pool:
        results = list(pool.map(lambda ch: quizgen.part_questions(ch["title"], ch["text"], 6, body.lang, body.subject), chunks))
    for i, ch in enumerate(chunks):
        qs, src = results[i]
        if len(qs) < 2:
            raise HTTPException(422, f"Part {i + 1} ({ch['title']}) has too little text to make questions. Upload a longer PDF.")
        sources.add(src)
        for q in qs:
            q["part"] = i + 1
        check, rest = qs[:3], qs[3:]
        final_part = rest if len(rest) >= 2 else qs[-2:]  # reuse if the part is short
        qid = uuid.uuid4().hex[:10]
        DB["quizzes"][qid] = {"subject": f"{body.subject.strip()} - Part {i + 1}", "questions": check, "source": src,
                              "owner": user["email"], "created": now(), "course_id": cid, "kind": "part"}
        parts.append({**ch, "quiz_id": qid})
        for q in final_part:
            final_qs.append({**q, "id": f"f{len(final_qs) + 1}"})
    fid = uuid.uuid4().hex[:10]
    DB["quizzes"][fid] = {"subject": f"{body.subject.strip()} - Final assessment", "questions": final_qs,
                          "source": "llm" if "llm" in sources else sorted(sources)[0], "owner": user["email"],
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


# ---------------- Weekly AI quizzes (teacher schedules, auto-generated every week) ----------------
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
    h, m = (int(x) for x in hhmm.split(":"))
    local = after.astimezone(IST)
    cand = local.replace(hour=h, minute=m, second=0, microsecond=0) + timedelta(days=(weekday - local.weekday()) % 7)
    if cand <= local:
        cand += timedelta(days=7)
    return cand.astimezone(timezone.utc)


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
    qid = uuid.uuid4().hex[:10]
    DB["quizzes"][qid] = {"subject": sc["title"], "questions": qs, "source": source, "owner": sc["teacher"], "created": now()}
    tid = uuid.uuid4().hex[:8]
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
    sid = uuid.uuid4().hex[:8]
    DB["schedules"][sid] = {
        "teacher": user["email"], "title": body.title.strip(), "class_name": " ".join(body.class_name.split()),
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
    return {"schedules": [_schedule_view(sid, sc) for sid, sc in reversed(list(DB["schedules"].items())) if sc["teacher"] == user["email"]]}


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


# ---- Students: their class's notes, for private AI practice ----
def _class_schedule(sid: str, user: dict) -> dict:
    sc = DB["schedules"].get(sid)
    if not sc or norm(sc["class_name"]) != norm(user.get("class_name")):
        raise HTTPException(404, "These notes are not shared with your class.")
    return sc


@app.get("/me/class-notes")
def class_notes(user: dict = Depends(require("student"))):
    out = []
    for sid, sc in reversed(list(DB["schedules"].items())):
        if norm(sc["class_name"]) == norm(user.get("class_name")):
            out.append({"notes_id": sid, "title": sc["title"], "teacher": DB["users"].get(sc["teacher"], {}).get("name", ""),
                        "weeks": len(sc["parts"]), "released": sc["next_week"] - 1, "status": sc["status"],
                        "next_quiz": sc.get("next_run") if sc["status"] == "active" else None, "day": DAYS[sc["weekday"]], "time": sc["time"],
                        "parts": [{"week": i + 1, "title": p["title"], "key_terms": p["key_terms"], "text": p["text"]} for i, p in enumerate(sc["parts"])]})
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
        raise HTTPException(400, "No such week.")
    text = sc["parts"][body.week - 1]["text"] if body.week else "\n\n".join(p["text"] for p in sc["parts"])
    label = f"{sc['title']} - Week {body.week} practice" if body.week else f"{sc['title']} - practice"
    qid = _make_quiz(label, text, body.num_questions, user["email"], body.lang)
    save()
    return _public_quiz(qid)


# ---------------- Free voice mock interview (used when ElevenLabs is unavailable) ----------------
class InterviewTurn(BaseModel):
    role: Literal["interviewer", "student"]
    text: str = Field(max_length=4000)


class InterviewBody(BaseModel):
    subject: str = Field(min_length=1, max_length=120)
    weak_topics: str = Field("", max_length=600)
    lang: Lang = "en"
    history: List[InterviewTurn] = Field(default_factory=list, max_length=40)


@app.post("/interview/turn")
def interview_turn(body: InterviewBody, user: dict = Depends(require("student"))):
    """One turn of the spoken viva. The browser does the speaking and listening; Gemini (or local Ollama) is the examiner."""
    if not quizgen.llm_enabled():
        raise HTTPException(503, "The free interview needs the AI (Gemini key or Ollama) on the server.")
    asked = sum(1 for t in body.history if t.role == "interviewer")
    convo = "\n".join(f"{'Interviewer' if t.role == 'interviewer' else 'Student'}: {t.text}" for t in body.history[-20:])
    lang = quizgen.LANGS.get(body.lang, "English")
    prompt = (
        f"You are the ClassMind Mock Interviewer, a calm, encouraging examiner running a short spoken viva for an Indian engineering student named {user['name']}.\n"
        f"Subject: {body.subject}. The student's weak topics from quizzes: {body.weak_topics or 'none yet'}.\n"
        f"Speak ONLY in {lang} (keep technical terms in English). Rules: 5 questions in total, ONE at a time; start easy, then go deeper; "
        "at least 3 questions on the weak topics (if none, cover core topics). After each answer react in one short sentence: what was right, "
        "and the correct point if something was wrong or missing. If the student doesn't know, give a one-line hint once. "
        "Keep every turn short and spoken: no lists, no markdown, no emojis.\n"
        f"Questions asked so far: {asked}.\n"
        + ("This is the start: greet the student by name in one sentence, then ask question 1.\n" if not body.history else
           "Continue: react to the student's last answer, then ask the next question.\n" if asked < 5 else
           "The student has answered question 5: react briefly, then give the final feedback: an overall score out of 10, two things done well, "
           "the two topics to revise first, one tip for a real viva, then thank them and say goodbye. Set finished to true.\n")
        + f"\nConversation so far:\n{convo or '(none)'}\n\n"
        'Return JSON only: {"say": "what you say aloud", "finished": true|false, "score_out_of_10": number or null, '
        '"strengths": [strings], "revise_topics": [strings]}'
    )
    raw = quizgen.llm(prompt, json_mode=True)
    try:
        out = json.loads(raw) if raw else None
        if isinstance(out, list):
            out = out[0]
        say = str(out["say"]).strip()
    except Exception:
        raise HTTPException(503, "The AI examiner is busy right now. Wait a few seconds and press Try again.")
    finished = bool(out.get("finished")) and asked >= 5
    score = out.get("score_out_of_10")
    return {
        "say": say, "finished": finished, "question_number": min(asked + (0 if finished else 1), 5),
        "score_out_of_10": score if finished and isinstance(score, (int, float)) else None,
        "strengths": [str(x) for x in (out.get("strengths") or [])][:3] if finished else [],
        "revise_topics": [str(x) for x in (out.get("revise_topics") or [])][:3] if finished else [],
        "engine": "gemini" if os.getenv("LLM_API_KEY") and time.time() >= quizgen._GEMINI_PAUSED_UNTIL else "local",
    }


@app.get("/health")
def health():
    return {"status": "ok", "users": len(DB["users"]), "automation": bool(N8N_WEBHOOK_URL), "reminders": bool(N8N_REMINDER_URL),
            "password_reset": bool(N8N_RESET_URL), "email_verification": bool(N8N_VERIFY_URL), "ai": quizgen.llm_enabled(), "gemini": bool(os.getenv("LLM_API_KEY")), "ollama": os.getenv("OLLAMA_MODEL") or False}
