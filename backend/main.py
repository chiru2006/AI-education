"""ClassMind backend (starter).

Runs with mock data so the frontend (Chinmay) and automation (Sona) can
integrate immediately. Real LLM + Supabase logic replaces the mock parts
later; the endpoint shapes in API.md stay the same.
"""
import os
import uuid
from collections import defaultdict
from typing import Dict, List, Optional

import httpx
from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel

load_dotenv()

# Comma-separated list: student site, teacher site, localhost
ALLOWED_ORIGINS = [
    o.strip()
    for o in os.getenv("ALLOWED_ORIGINS", "http://localhost:3000").split(",")
    if o.strip()
]
N8N_WEBHOOK_URL = os.getenv("N8N_WEBHOOK_URL", "")

app = FastAPI(title="ClassMind API", version="0.1.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=ALLOWED_ORIGINS,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# ---------- In-memory store (replaced by Supabase later) ----------
QUIZZES: Dict[str, dict] = {}
ATTEMPTS: Dict[str, List[dict]] = defaultdict(list)  # student_id -> attempts
TESTS: Dict[str, dict] = {}  # assigned tests
STUDENTS: Dict[str, dict] = {}  # email -> {name, email, class_name}


# ---------- Models ----------
class Question(BaseModel):
    id: str
    text: str
    options: List[str]
    answer_index: int
    topic: str


class GenerateQuizRequest(BaseModel):
    subject: str
    material_text: Optional[str] = None
    num_questions: int = 5


class SubmitRequest(BaseModel):
    student_id: str
    quiz_id: str
    answers: Dict[str, int]  # question_id -> chosen option index


class RegisterStudent(BaseModel):
    name: str
    email: str
    class_name: str


class AssignRequest(BaseModel):
    teacher_id: str
    quiz_id: str
    class_name: str
    due_date: Optional[str] = None


# ---------- Helpers ----------
def mock_questions(subject: str, n: int) -> List[Question]:
    """Placeholder for LLM generation (llm.py later)."""
    topics = ["Basics", "Concepts", "Applications", "Problem solving", "Theory"]
    qs = []
    for i in range(n):
        qs.append(
            Question(
                id=f"q{i + 1}",
                text=f"[{subject}] Sample question {i + 1}?",
                options=["Option A", "Option B", "Option C", "Option D"],
                answer_index=i % 4,
                topic=topics[i % len(topics)],
            )
        )
    return qs


async def notify_n8n(event: str, payload: dict) -> None:
    """Fire-and-forget webhook to Sona's n8n workflows."""
    if not N8N_WEBHOOK_URL:
        return
    try:
        async with httpx.AsyncClient(timeout=5) as client:
            await client.post(N8N_WEBHOOK_URL, json={"event": event, **payload})
    except Exception:
        pass  # automation must never break the API


# ---------- Routes ----------
@app.get("/health")
def health():
    return {"status": "ok"}


@app.post("/generate-quiz")
def generate_quiz(req: GenerateQuizRequest):
    quiz_id = str(uuid.uuid4())[:8]
    questions = mock_questions(req.subject, req.num_questions)
    QUIZZES[quiz_id] = {"subject": req.subject, "questions": questions}
    # Do not leak answers to the student client
    public = [q.model_dump(exclude={"answer_index"}) for q in questions]
    return {"quiz_id": quiz_id, "subject": req.subject, "questions": public}


@app.post("/submit-attempt")
def submit_attempt(req: SubmitRequest):
    quiz = QUIZZES.get(req.quiz_id)
    if not quiz:
        raise HTTPException(404, "Quiz not found")
    correct, topic_stats = 0, defaultdict(lambda: {"correct": 0, "total": 0})
    for q in quiz["questions"]:
        topic_stats[q.topic]["total"] += 1
        if req.answers.get(q.id) == q.answer_index:
            correct += 1
            topic_stats[q.topic]["correct"] += 1
    total = len(quiz["questions"])
    attempt = {
        "quiz_id": req.quiz_id,
        "subject": quiz["subject"],
        "score": correct,
        "total": total,
        "topics": dict(topic_stats),
    }
    ATTEMPTS[req.student_id].append(attempt)
    return {"score": correct, "total": total, "percent": round(100 * correct / total)}


@app.get("/gap-report/{student_id}")
def gap_report(student_id: str):
    agg = defaultdict(lambda: {"correct": 0, "total": 0})
    for a in ATTEMPTS.get(student_id, []):
        for topic, s in a["topics"].items():
            agg[topic]["correct"] += s["correct"]
            agg[topic]["total"] += s["total"]
    topics = [
        {
            "topic": t,
            "accuracy": round(100 * s["correct"] / s["total"]),
            "status": "weak" if s["correct"] / s["total"] < 0.6 else "strong",
        }
        for t, s in agg.items()
    ]
    topics.sort(key=lambda x: x["accuracy"])
    return {"student_id": student_id, "topics": topics}


@app.post("/students")
def register_student(req: RegisterStudent):
    """Called on student signup so the class roster (and emails) are known."""
    STUDENTS[req.email.lower()] = req.model_dump()
    return {"status": "registered"}


@app.get("/students/{class_name}")
def class_students(class_name: str):
    return {"class_name": class_name, "students": [s for s in STUDENTS.values() if s["class_name"] == class_name]}


@app.post("/assign-test")
async def assign_test(req: AssignRequest):
    if req.quiz_id not in QUIZZES:
        raise HTTPException(404, "Quiz not found")
    test_id = str(uuid.uuid4())[:8]
    TESTS[test_id] = req.model_dump()
    emails = [s["email"] for s in STUDENTS.values() if s["class_name"] == req.class_name]
    await notify_n8n("test_assigned", {"test_id": test_id, **req.model_dump(), "student_emails": emails})
    return {"test_id": test_id, "status": "assigned", "notified": len(emails)}


@app.get("/teacher/results/{test_id}")
def teacher_results(test_id: str):
    test = TESTS.get(test_id)
    if not test:
        raise HTTPException(404, "Test not found")
    rows = []
    for student, attempts in ATTEMPTS.items():
        for a in attempts:
            if a["quiz_id"] == test["quiz_id"]:
                rows.append({"student_id": student, "score": a["score"], "total": a["total"]})
    return {"test_id": test_id, "results": rows}
