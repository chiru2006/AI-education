# ClassMind automation (n8n)

| File | Triggered by | What it does |
|---|---|---|
| test-assigned.json | Teacher publishes a test (`N8N_WEBHOOK_URL`) | Sends each student of the class their own email with the test title, teacher and due date |
| revision-reminder.json | Teacher clicks "Email revision plans" (`N8N_REMINDER_URL`) | Sends each student an email listing their own weak topics |
| password-reset.json | User clicks "Forgot password?" (`N8N_RESET_URL`) | Emails the 6-digit reset code (valid 15 minutes) |
| verify-email.json | Someone signs up (`N8N_VERIFY_URL`) | Emails the 6-digit sign-up code |
| file-shared.json | Teacher uploads a file to the Library for a class (`N8N_FILES_URL`) | Emails every student of the class: what was shared (notes, lab manual, question paper ...), by which teacher, with a link to the Notes library |

Import: n8n -> Workflows -> Import from file, connect a Gmail OAuth2 credential on the Gmail node, publish.
Put the production webhook URLs (https://<your-n8n>/webhook/<path>) into backend/.env.

## 4. Verify Email (sign-up)
- File: `verify-email.json` · Webhook: `POST /webhook/classmind-verify-email`
- The backend sends `{event:"verify_email", email, name, role, code}` when someone signs up; Gmail emails the 6-digit code (valid 15 minutes). The account only works after the code is entered.
- Backend setting: `N8N_VERIFY_URL=https://gmu128.app.n8n.cloud/webhook/classmind-verify-email`

## 5. File Shared (Library)
- File: `file-shared.json` · Webhook: `POST /webhook/classmind-file-shared`
- When a teacher uploads a file to **Library** and shares it with a class, the backend sends
  `{event:"file_shared", file_id, title, kind, subject, class_name, teacher, filename, site_url, student_emails:[...]}`.
- The workflow splits `student_emails` and Gmail sends each student their own email with the file title, type
  (Notes / Lab manual / Question paper ...), the teacher's name and a link to `/student/library`.
- Private uploads (no class) and student uploads never trigger it.
- Backend settings (Railway → Variables):
  - `N8N_FILES_URL=https://gmu128.app.n8n.cloud/webhook/classmind-file-shared`
  - `SITE_URL=https://ai-education-livid.vercel.app` (used for the link in the email)
- Test: import → connect the Gmail credential → **Publish** (active). Then upload a PDF as a teacher in Library with your class;
  `/health` shows `"file_emails": true` when the URL is set.

## All webhooks at a glance
| Workflow | Path | Backend variable |
|---|---|---|
| Test assigned | `classmind-test-assigned` | `N8N_WEBHOOK_URL` |
| Revision reminder | `classmind-revision-reminder` | `N8N_REMINDER_URL` |
| Password reset | `classmind-password-reset` | `N8N_RESET_URL` |
| Verify email | `classmind-verify-email` | `N8N_VERIFY_URL` |
| File shared | `classmind-file-shared` | `N8N_FILES_URL` |
