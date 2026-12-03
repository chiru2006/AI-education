# ClassMind backend (FastAPI)

```
cd backend
python -m venv venv
venv\Scripts\activate          # Windows  (mac/linux: source venv/bin/activate)
pip install -r requirements.txt
copy .env.example .env         # then edit .env
uvicorn main:app --reload --port 8000
```
Open http://localhost:8000/docs to try every endpoint. See API.md for shapes.
