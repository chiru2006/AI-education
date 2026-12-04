# ClassMind backend (FastAPI)

## Run locally
```
cd backend
python -m venv venv
venv\Scripts\activate            # Windows   (mac/linux: source venv/bin/activate)
python -m pip install -r requirements.txt
copy .env.example .env           # then fill in .env
python -m uvicorn main:app --reload --host 0.0.0.0 --port 8000
```
Open http://localhost:8000/docs to try every endpoint (see API.md). `/health` shows whether automation and AI are switched on.

## Deploy (Railway)
Root directory `backend`; `railway.json` sets the start command and health check.
Add a volume mounted at `/data` and set `DATA_FILE=/data/classmind_data.json` so data survives redeploys.
Environment variables: `ALLOWED_ORIGINS` (both frontend URLs, comma-separated), `N8N_WEBHOOK_URL`, `N8N_REMINDER_URL`, `LLM_API_KEY` (optional), `DATA_FILE`.
