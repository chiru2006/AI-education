# ClassMind automation (n8n)

| File | Triggered by | What it does |
|---|---|---|
| test-assigned.json | Teacher publishes a test (`N8N_WEBHOOK_URL`) | Sends each student of the class their own email with the test title, teacher and due date |
| revision-reminder.json | Teacher clicks "Email revision plans" (`N8N_REMINDER_URL`) | Sends each student an email listing their own weak topics |
| password-reset.json | User clicks "Forgot password?" (`N8N_RESET_URL`) | Emails the 6-digit reset code (valid 15 minutes) |

Import: n8n -> Workflows -> Import from file, connect a Gmail OAuth2 credential on the Gmail node, publish.
Put the production webhook URLs (https://<your-n8n>/webhook/<path>) into backend/.env.

## 4. Verify Email (sign-up)
- File: `verify-email.json` · Webhook: `POST /webhook/classmind-verify-email`
- The backend sends `{event:"verify_email", email, name, role, code}` when someone signs up; Gmail emails the 6-digit code (valid 15 minutes). The account only works after the code is entered.
- Backend setting: `N8N_VERIFY_URL=https://gmu128.app.n8n.cloud/webhook/classmind-verify-email`
