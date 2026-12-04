# ClassMind API v1

Base URL = `NEXT_PUBLIC_API_URL` (local: http://localhost:8000). Try everything at `/docs`.
Requests marked 🔒 need `Authorization: Bearer <token>` (token comes from signup/login).

| Method | Path | Who | Body | Returns |
|---|---|---|---|---|
| POST | /auth/signup | anyone | `{name, email, password, role, class_name?}` | `{token, user}` |
| POST | /auth/login | anyone | `{email, password, role}` | `{token, user}` |
| POST | /auth/verify | anyone | `{email, code}` | activates the account after sign-up, returns `{token, user}` |
| POST | /auth/resend-verify | anyone | `{email}` | emails a new sign-up code (max once a minute) |
| POST | /auth/forgot | anyone | `{email, role}` | emails a 6-digit code (15 min) |
| POST | /auth/reset | anyone | `{email, code, new_password}` | `{token, user}` (signs out other sessions) |
| POST | /auth/logout | 🔒 | - | `{status}` |
| GET | /me | 🔒 | - | user |
| POST | /extract-text | 🔒 | file (PDF / photo JPG-PNG / .txt) | `{filename, characters, figures, scanned_pages, text}`; pictures become `[[img:id]] Figure: <AI description>` lines, scanned pages and photos are read by AI |
| GET | /images/{id} | anyone | - | a picture extracted from notes (JPEG) |
| POST | /generate-quiz | 🔒 | `{subject, material_text?, num_questions, lang: en/kn/hi}` | quiz without answers |
| GET | /quiz/{quiz_id} | 🔒 | - | quiz without answers |
| POST | /submit-attempt | 🔒 student | `{quiz_id, answers:{qid: index}, seconds?}` | `{score, total, percent, topics, review}` |
| GET | /me/tests | 🔒 student | - | tests for my class (+ done/score) |
| GET | /me/attempts | 🔒 student | - | `{attempts, subjects}` |
| DELETE | /me/attempts/practice | 🔒 student | - | clears own practice quizzes (tests and courses kept) `{removed}` |
| GET | /interview/history | 🔒 student | - | past viva / interview report cards, newest first `{history}` |
| POST | /interview/history | 🔒 student | `{mode, level, subject, review}` | saves a premium-voice report `{id}` |
| DELETE | /interview/history/{id} | 🔒 student | - | deletes one report |
| DELETE | /interview/history | 🔒 student | - | clears all reports `{removed}` |
| GET | /me/gap-report | 🔒 student | - | `{topics}` |
| POST | /assign-test | 🔒 teacher | `{title, class_name, due_date?, material_text?, num_questions, lang, publish?}` | creates a **draft** (or publishes if `publish: true`) |
| GET | /teacher/tests/{id} | 🔒 teacher | - | test with questions and answers (for review) |
| PUT | /teacher/tests/{id}/questions | 🔒 teacher | `{questions:[{id, topic, text, options, answer_index}]}` | edit before any submission |
| POST | /teacher/tests/{id}/publish | 🔒 teacher | - | opens the test and emails the class |
| DELETE | /teacher/tests/{id} | 🔒 teacher | - | deletes the test and its results |
| POST | /send-reminders | 🔒 teacher | `{class_name}` | `{students, reminded, emailed}` |
| GET | /teacher/summary | 🔒 teacher | - | `{tests, submissions, average, topics, results}` |
| GET / POST | /me/notes | 🔒 | `{title, text}` | saved notes library |
| DELETE | /me/notes/{id} | 🔒 | - | remove a note |
| POST | /companion/ask | 🔒 | `{question, lang}` | answer (Gemini) + matching passages from the notes |
| POST | /courses | 🔒 student | `{subject, material_text, lang}` | splits the subject into **4 parts** (notes, key terms, 3-question check each) + **Part 5 final assessment** |
| GET | /courses | 🔒 student | - | my courses with progress (0–5) |
| GET | /courses/{id} | 🔒 student | - | parts with unlocked / done / check %, final status |
| GET | /courses/{id}/report | 🔒 student | - | overall %, grade, per-part score, strongest / weakest part, recommendations (after Part 5) |
| DELETE | /courses/{id} | 🔒 student | - | delete a course and its scores |
| POST | /teacher/schedules | 🔒 teacher | `{title, class_name, material_text, weeks, weekday (0=Mon), time "HH:MM" IST, num_questions, lang, start_now}` | splits notes into one part per week; a new AI quiz is published + emailed every week |
| GET | /teacher/schedules | 🔒 teacher | - | my weekly schedules (released weeks, next run) |
| POST | /teacher/schedules/{id}/run | 🔒 teacher | - | release the next week's quiz now |
| POST | /teacher/schedules/{id}/pause | 🔒 teacher | - | pause / resume |
| DELETE | /teacher/schedules/{id} | 🔒 teacher | - | delete the schedule (released quizzes stay) |
| GET | /me/class-notes | 🔒 student | - | notes teachers shared with my class (by week) |
| POST | /me/class-notes/{id}/quiz | 🔒 student | `{week?, num_questions, lang}` | private AI practice quiz from those notes |
| POST | /interview/turn | 🔒 student | `{subject, weak_topics, lang, history:[{role, text}]}` | free voice mock interview: next thing the examiner says (Gemini, then local Ollama); after 5 answers returns score, strengths, topics to revise |
| GET | /health | anyone | - | which features are switched on |

Question source: the AI if one is configured, otherwise built from the given notes. Without notes the request is rejected (422).
n8n: `/assign-test` POSTs `{event:"test_assigned", test_id, title, class_name, due_date, teacher, student_emails}` to `N8N_WEBHOOK_URL`.
Data is stored in `DATA_FILE` (default `classmind_data.json`, never commit it).
n8n: `/send-reminders` POSTs `{event:"revision_reminder", class_name, teacher, students:[{email, name, weak_topics}]}` to `N8N_REMINDER_URL`.
n8n: `/auth/forgot` POSTs `{event:"password_reset", email, name, code}` to `N8N_RESET_URL`.
Courses: course quizzes are submitted with `/submit-attempt` like any quiz (retakes allowed). Parts unlock in order; Part 5 unlocks after Part 4. Subject score = 40% average of the part checks + 60% final assessment; per-part score = 40% its check + 60% its questions in the final. Grades: A+ ≥ 90, A ≥ 80, B ≥ 70, C ≥ 60, D ≥ 50, else F.
n8n: `/auth/signup` POSTs `{event:"verify_email", email, name, role, code}` to `N8N_VERIFY_URL`. Sign-up returns `{status:"verify"}` and no token until the code is entered; login of an unverified account returns 403 `EMAIL_NOT_VERIFIED…`. If `N8N_VERIFY_URL` is empty, accounts are active immediately (local testing).
Weekly quizzes: a background task checks every minute and releases due weeks (India time, `TZ_OFFSET_MINUTES=330`). Each release is a normal published test, so the class is emailed through `N8N_WEBHOOK_URL` and results appear in `/teacher/summary`.
Privacy: teachers only ever see attempts on tests they set (assigned or weekly). Practice quizzes, class-notes practice, courses, Companion and gap reports are private to the student.
AI order: Gemini Flash → Gemini Flash-Lite → second cloud AI (any OpenAI-compatible provider, e.g. NVIDIA Nemotron via `CLOUD2_BASE_URL`, `CLOUD2_API_KEY`, `CLOUD2_MODEL`) → local Ollama (if `OLLAMA_MODEL` is set) → notes-based generator. A provider that answers "busy" (429/503) is skipped for 2 minutes. `/health` shows `gemini`, `cloud2` and `ollama`.
Images: pictures in PDFs are saved next to `DATA_FILE` in `images/` (never commit it), described by the AI (Gemini, or a local Ollama vision model via `OLLAMA_VISION_MODEL`), and placed after the paragraph they match. Scanned pages and photos of notes are turned into text by the AI. Up to `MAX_FIGURES` (40) pictures per PDF.
Picture questions: when notes contain figures, about a third of the questions are about them; such questions carry `"image": "<id>"` (shown above the question, in the result review and in the teacher's test review; kept when the teacher edits questions).
Mock interview: the website uses the ElevenLabs agent (language and first message set per student: English / Hindi / Kannada). If the widget cannot load within 12 s, or the student taps "switch", it uses free voice mode: browser speech + `/interview/turn`.
Database: with `DATABASE_URL` set, all data is stored in Supabase PostgreSQL (tables: users, sessions, password_resets, email_verifications, quizzes, tests, attempts, courses, notes, schedules; see `schema.sql`). Each row has readable columns plus the full record in `data` (jsonb); only changed rows are written. On first start an empty database is filled from the existing JSON file. If the database cannot be reached, the backend uses the JSON file and `/health` shows `"database": "json"`. Row Level Security is on with no policies, so Supabase's public API keys cannot read any table; only the backend's direct connection can.
