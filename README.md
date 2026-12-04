# ClassMind

**Turn any notes into practice, and any result into a plan.**

ClassMind is a learning and exam-prep platform with two separate portals. Students build quizzes from their own notes and get an instant gap report showing what to revise. Teachers assign tests to a class, students are emailed automatically, and the teacher sees where the whole class struggles.

Team **Axon-C²S** · CODE RUSH 24-hour hackathon, GM University, Davangere
Domain: **AI for Education & Smart Learning**

| Member | Role | Owns |
|---|---|---|
| Chiranth H N | Backend & AI | `backend/` |
| A V Chinmay Shetty | Frontend | `frontend/` |
| Sona M V | Automation & Voice | `automation/`, ElevenLabs agent |

---

## The problem
Students revise from long notes without knowing which topics they are weak in, and practice questions rarely match their own syllabus. Teachers spend hours writing tests and checking answers, and still cannot easily see which topics the whole class is struggling with.

## What ClassMind does
**Student portal**
- Sign up with name, email, password and class; a **6-digit code is emailed to verify the address** before the account works. "Forgot password?" emails a 6-digit reset code.
- **Subject courses:** upload a subject PDF and ClassMind splits it into **4 parts** (study notes + key terms + a 3-question check each, unlocked one by one). **Part 5 is a final assessment** across all parts, followed by a **subject performance report**: overall % and grade, score per part, strongest and weakest part, and what to revise.
- **Class notes:** see the notes teachers shared with the class, week by week, and make a private **AI practice quiz** from any week or turn them into a 4-part course.
- **Diagrams and scanned notes:** pictures in PDFs are kept and shown inside the notes, and the AI explains each diagram so quizzes and the Companion can use it. Scanned PDFs and photos of notes (even handwritten) are read by the AI. Quizzes include **picture questions** that show the diagram above the question.
- **Practice from notes:** upload a PDF or paste notes and a quiz is generated from that material (private to the student).
- Take **assigned tests** from teachers; timed, one question at a time.
- **Instant result:** score, per-topic **gap report** (below 60% = weak), what to revise next, and a full answer review with correct answers.
- Dashboard with assigned tests (done / pending), recent scores and average score per subject.
- **Study Companion:** save notes and ask questions; the answer comes from the student's own notes (Gemini writes the answer when enabled, otherwise the most relevant passages are shown).
- Quizzes and answers in **English, Kannada or Hindi** (Kannada / Hindi need the Gemini key).
- **AI Mock Interview (ElevenLabs voice agent, in English / Hindi / Kannada; switches automatically to a free browser-voice mode powered by Gemini or local Ollama if ElevenLabs is unavailable or out of minutes):** a spoken 5-question viva on the chosen subject that focuses on the student's own weak topics, corrects wrong answers and ends with a score out of 10 and topics to revise.
- Works on phones (responsive layout).

**Teacher portal**
- **Weekly AI quizzes:** upload a subject's notes once and pick a day and time; every week ClassMind writes a new AI quiz from the next part of the notes, publishes it to the class and emails the students. Run a week early, pause or delete any time.
- Create a test for a class from a topic, due date and notes; questions are generated as a **draft**.
- **Review and edit** every question and the correct answer, then **publish**; every student in that class is **emailed automatically** (n8n + Gmail). Tests can be deleted; questions lock once students submit.
- See submissions per test, class average, a **"where the class struggles"** topic chart and each student's result.
- **Email revision plans:** each student receives their own weak topics by email.
- **Privacy:** teachers only see results of quizzes they set (assigned tests and weekly quizzes), never a student's private practice, courses or reports.

## How questions are generated
1. **AI** (Gemini → NVIDIA Nemotron → local Ollama): the AI writes exam-style MCQs from the notes.
2. **From the notes** when no AI answers: key terms are found in the notes and turned into fill-in-the-blank MCQs, with other key terms from the same notes as options; headings in the notes become topics.
3. With no notes, the app asks the user to upload or paste notes. Every question comes from real notes.

## Architecture
```
Student portal (Next.js) ─┐                        ┌─> Question generation (Gemini / notes)
                          ├─> Backend (FastAPI) ───┼─> Supabase PostgreSQL (JSON-file fallback)
Teacher portal (Next.js) ─┘                        └─> n8n webhooks ──> Gmail ──> students
```
The two portals are the same Next.js app deployed twice; `NEXT_PUBLIC_APP_ROLE` decides which portal a deployment is.

## Database
All data is stored in **Supabase (PostgreSQL)**: users, sessions, tests, quiz attempts, courses, notes and weekly schedules each have their own table (`backend/schema.sql`). Tables are locked with Row Level Security so only the backend can read them. Without a database connection the backend falls back to a local JSON file, so it still runs offline.

## Technologies
| Layer | Technology |
|---|---|
| Frontend | Next.js 16 (React, TypeScript), Tailwind CSS 4, Recharts |
| Backend | Python, FastAPI, Pydantic, pypdf, httpx |
| AI | Google Gemini API (optional) + notes-based question generator |
| Auth | Email + password (PBKDF2-hashed), bearer tokens, role-based access |
| Voice AI | ElevenLabs Conversational AI agent ("ClassMind Mock Interviewer"), embedded widget |
| Automation | n8n Cloud workflows + Gmail |
| Hosting | Vercel (two frontend sites), Railway (backend) |

## Repository structure
```
backend/      FastAPI API (main.py), question generator (quizgen.py), API.md
frontend/     Next.js app: app/student/*, app/teacher/*, components/, lib/api.ts
automation/   n8n workflow exports (test-assigned, revision-reminder, password-reset)
```

## Setup
### 1. Backend
```
cd backend
python -m venv venv
venv\Scripts\activate                 # mac/linux: source venv/bin/activate
python -m pip install -r requirements.txt
copy .env.example .env                # mac/linux: cp .env.example .env
python -m uvicorn main:app --reload --host 0.0.0.0 --port 8000
```
Check http://localhost:8000/health and the API docs at http://localhost:8000/docs.

`backend/.env`
| Variable | Purpose |
|---|---|
| `ALLOWED_ORIGINS` | Frontend URLs allowed to call the API (comma-separated) |
| `N8N_WEBHOOK_URL` | n8n "test assigned" webhook |
| `N8N_REMINDER_URL` | n8n "revision reminder" webhook |
| `N8N_RESET_URL` | n8n "password reset" webhook |
| `SESSION_DAYS` | How long a sign-in lasts (default 7) |
| `LLM_API_KEY` | Google Gemini key (optional) |
| `DATA_FILE` | Where data is saved (default `classmind_data.json`) |

### 2. Frontend
```
cd frontend
npm install
```
Create `frontend/.env.local`:
```
NEXT_PUBLIC_API_URL=http://localhost:8000
NEXT_PUBLIC_APP_ROLE=            # empty = both portals; "student" or "teacher" for a single portal
NEXT_PUBLIC_ELEVENLABS_AGENT_ID=agent_0201m8y2dtsxfynsr4evkp3z08r3   # mock-interview voice agent
```
```
npm run dev
```
Student portal: http://localhost:3000/student/login · Teacher portal: http://localhost:3000/teacher/login

### 3. Automation (n8n)
Import the three files from `automation/` into n8n, connect a Gmail credential on each Gmail node, publish, and put the production webhook URLs into `backend/.env`.

## Deployment
- **Backend → Railway:** root directory `backend`, volume mounted at `/data`, `DATA_FILE=/data/classmind_data.json`, plus the variables above.
- **Frontend → Vercel (two projects):** root directory `frontend`; both get `NEXT_PUBLIC_API_URL`; one gets `NEXT_PUBLIC_APP_ROLE=student`, the other `NEXT_PUBLIC_APP_ROLE=teacher`. Add both URLs to `ALLOWED_ORIGINS` on the backend.

## Privacy & security
- Separate student and teacher portals; every API call checks the user's role.
- Passwords are stored only as salted PBKDF2 hashes; sign-ins expire after 7 days; reset codes expire after 15 minutes and lock after 5 wrong tries.
- Student self-practice is private; teachers see only tests they assigned.
- API keys stay on the backend in `.env`, which is never committed.
- Every student gets their own email, so no student sees another's address.

## Roadmap
Save mock-interview scores to the student dashboard, LMS integration (Google Classroom / Moodle), login rate-limiting, and pictures stored in Supabase Storage.
