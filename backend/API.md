# ClassMind API (v0.1, in-memory mock data)

Base URL: `NEXT_PUBLIC_API_URL` (local: http://localhost:8000). Interactive docs: `/docs`.

| Method | Path | Body | Returns |
|---|---|---|---|
| GET | /health | - | `{status:"ok"}` |
| POST | /students | `{name, email, class_name}` | `{status}` |
| GET | /students/{class_name} | - | `{class_name, students:[...]}` |
| POST | /generate-quiz | `{subject, material_text?, num_questions?}` | `{quiz_id, subject, questions:[{id,text,options[],topic}]}` |
| POST | /submit-attempt | `{student_id, quiz_id, answers:{question_id: option_index}}` | `{score, total, percent}` |
| GET | /gap-report/{student_id} | - | `{student_id, topics:[{topic, accuracy, status}]}` |
| POST | /assign-test | `{teacher_id, quiz_id, class_name, due_date?}` | `{test_id, status, notified}` |
| GET | /teacher/results/{test_id} | - | `{test_id, results:[{student_id, score, total}]}` |

**n8n:** on `/assign-test` the backend POSTs to `N8N_WEBHOOK_URL`:
`{event:"test_assigned", test_id, teacher_id, quiz_id, class_name, due_date, student_emails:[...]}`

Data is in memory for now (resets on restart). Supabase replaces it next.
