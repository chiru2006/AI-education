"""
storage.py - saves and loads ClassMind's data.

The app keeps all its data in one dictionary in memory (DB in main.py).
This file loads that dictionary at start-up and saves it after every change:

  - DATABASE_URL set (Supabase or any PostgreSQL): each collection has its own table
    (users, sessions, tests, attempts, courses, ...). A row has a few readable columns
    plus the whole record in a `data` (jsonb) column.
  - No DATABASE_URL, or the database can't be reached: a local JSON file (DATA_FILE).

Saving only writes the rows that changed since the last save (see Store._save_db).
"""
import hashlib
import json
import os
import ssl
import threading
import uuid
from dataclasses import dataclass
from typing import Callable, Dict, Iterator, List, Tuple
from urllib.parse import parse_qs, unquote, urlparse


def empty() -> dict:
    """The data of a brand-new ClassMind."""
    return {
        "users": {}, "tokens": {}, "quizzes": {}, "tests": {}, "attempts": [], "resets": {},
        "notes": {}, "courses": {}, "verifies": {}, "schedules": {}, "materials": {}, "files": {}, "interviews": {},
    }


# ---------------------------------------------------------------------
# How each part of the in-memory data maps to a database table
# ---------------------------------------------------------------------

@dataclass
class Table:
    name: str                                         # table name in the database
    key: str                                          # primary key column
    columns: List[Tuple[str, str]]                    # (column name, field of the record) for readable columns
    rows: Callable[[dict], Iterator[Tuple[str, dict]]]   # DB -> (key, record) for every row
    put: Callable[[dict, str, dict], None]            # puts a loaded record back into DB


def _rows_of(collection: str):
    """Rows of a collection stored as {key: record}."""
    return lambda db: iter(db[collection].items())


def _put_into(collection: str):
    def put(db, key, record):
        db[collection][key] = record
    return put


def _attempt_rows(db):
    """Attempts are a list; each gets an id the first time it is saved."""
    for attempt in db["attempts"]:
        if "id" not in attempt:
            attempt["id"] = uuid.uuid4().hex[:12]
        yield attempt["id"], attempt


def _put_attempt(db, key, record):
    db["attempts"].append(record)


def _note_rows(db):
    """Notes are stored per owner ({owner: {note_id: note}}); in the table the owner is a column."""
    for owner, notes in db["notes"].items():
        for note_id, note in notes.items():
            yield note_id, {**note, "_owner": owner}


def _put_note(db, key, record):
    owner = record.pop("_owner", "")
    db["notes"].setdefault(owner, {})[key] = record


# Order matters: users first, because other tables refer to users.email.
TABLES = [
    Table("users", "email",
          [("name", "name"), ("role", "role"), ("class_name", "class_name"), ("created_at", "created")],
          _rows_of("users"), _put_into("users")),
    Table("sessions", "token",
          [("email", "email"), ("expires_at", "exp")],
          _rows_of("tokens"), _put_into("tokens")),
    Table("password_resets", "email",
          [("expires_at", "exp")],
          _rows_of("resets"), _put_into("resets")),
    Table("email_verifications", "email",
          [("expires_at", "exp")],
          _rows_of("verifies"), _put_into("verifies")),
    Table("quizzes", "id",
          [("subject", "subject"), ("owner", "owner"), ("source", "source"), ("kind", "kind"),
           ("course_id", "course_id"), ("created_at", "created")],
          _rows_of("quizzes"), _put_into("quizzes")),
    Table("tests", "id",
          [("title", "title"), ("class_name", "class_name"), ("teacher", "teacher"), ("status", "status"),
           ("due_date", "due_date"), ("quiz_id", "quiz_id"), ("schedule_id", "schedule_id"), ("week", "week"),
           ("created_at", "created")],
          _rows_of("tests"), _put_into("tests")),
    Table("attempts", "id",
          [("student", "student"), ("subject", "subject"), ("score", "score"), ("total", "total"),
           ("quiz_id", "quiz_id"), ("test_id", "test_id"), ("course_id", "course_id"), ("submitted_at", "at")],
          _attempt_rows, _put_attempt),
    Table("courses", "id",
          [("owner", "owner"), ("subject", "subject"), ("created_at", "created")],
          _rows_of("courses"), _put_into("courses")),
    Table("notes", "id",
          [("owner", "_owner"), ("title", "title"), ("created_at", "created")],
          _note_rows, _put_note),
    Table("schedules", "id",
          [("teacher", "teacher"), ("title", "title"), ("class_name", "class_name"), ("status", "status"),
           ("next_run", "next_run"), ("created_at", "created")],
          _rows_of("schedules"), _put_into("schedules")),
    Table("materials", "id",
          [("teacher", "teacher"), ("title", "title"), ("class_name", "class_name"), ("created_at", "created")],
          _rows_of("materials"), _put_into("materials")),
    Table("files", "id",
          [("owner", "owner"), ("title", "title"), ("kind", "kind"), ("subject", "subject"),
           ("class_name", "class_name"), ("created_at", "created")],
          _rows_of("files"), _put_into("files")),
    Table("interviews", "id",
          [("student", "student"), ("mode", "mode"), ("subject", "subject"), ("created_at", "created")],
          _rows_of("interviews"), _put_into("interviews")),
]


def _fingerprint(record) -> str:
    """A short hash of a record, to notice when it has changed."""
    return hashlib.md5(json.dumps(record, sort_keys=True, default=str).encode()).hexdigest()


def _column_value(value):
    """Value for a readable column: empty -> NULL, lists/dicts -> JSON text."""
    if value is None or value == "":
        return None
    if isinstance(value, (dict, list)):
        return json.dumps(value)
    return value


# ---------------------------------------------------------------------
# The store
# ---------------------------------------------------------------------

class Store:
    def __init__(self, data_file: str):
        self.data_file = data_file
        self.url = os.getenv("DATABASE_URL", "").strip()
        self.lock = threading.Lock()
        self.conn = None
        self.mode = "json"          # "database" once connected
        self.error = ""
        # fingerprint of every row as last saved: {table: {key: fingerprint}}
        self.saved: Dict[str, Dict[str, str]] = {t.name: {} for t in TABLES}

    def describe(self) -> dict:
        return {"mode": self.mode, "error": self.error or None}

    # ---------- connecting ----------

    def _connect(self):
        """Connect with pg8000, a pure-Python PostgreSQL driver (no DLLs, so Windows security doesn't block it)."""
        import pg8000.dbapi

        url = urlparse(self.url)
        query = parse_qs(url.query)
        is_local = url.hostname in ("localhost", "127.0.0.1") or query.get("sslmode", [""])[0] == "disable"
        settings = dict(
            user=unquote(url.username or "postgres"),
            password=unquote(url.password or "") or None,
            host=url.hostname,
            port=url.port or 5432,
            database=(url.path or "/postgres").lstrip("/") or "postgres",
            timeout=15,
        )
        if is_local:
            self.conn = pg8000.dbapi.connect(**settings)
            return
        try:
            self.conn = pg8000.dbapi.connect(**settings, ssl_context=ssl.create_default_context())
        except Exception as e:
            if "CERTIFICATE" not in str(e).upper() and "SSL" not in str(e).upper():
                raise
            # still encrypted, but without checking the certificate (some poolers use their own CA)
            context = ssl.create_default_context()
            context.check_hostname = False
            context.verify_mode = ssl.CERT_NONE
            self.conn = pg8000.dbapi.connect(**settings, ssl_context=context)

    # ---------- loading ----------

    def load(self) -> dict:
        if self.url:
            try:
                return self._load_database()
            except Exception as e:
                self.error = f"{type(e).__name__}: {e}"[:300]
                print(f"[storage] database not reachable, using the JSON file instead: {self.error}", flush=True)
                self.conn = None
        self.mode = "json"
        return self._load_json()

    def _load_database(self) -> dict:
        self._connect()
        db = empty()
        row_count = 0
        cur = self.conn.cursor()
        for table in TABLES:
            cur.execute(f"select {table.key}, data from {table.name}")
            for key, record in cur.fetchall():
                if isinstance(record, str):
                    record = json.loads(record)
                table.put(db, key, record)
                self.saved[table.name][key] = _fingerprint(record)
                row_count += 1
        cur.close()
        self.conn.commit()
        self.mode = "database"
        print(f"[storage] connected to the database ({row_count} rows)", flush=True)

        if row_count == 0:
            # first run with a new database: bring over the data from the JSON file
            old = self._load_json()
            if any(old[k] for k in ("users", "tests", "attempts", "quizzes")):
                print("[storage] database is empty: copying data from the JSON file into it", flush=True)
                return old   # the first save() writes all of it to the database
        return db

    def _load_json(self) -> dict:
        try:
            with open(self.data_file, encoding="utf-8") as f:
                data = json.load(f)
            for key, default in empty().items():
                data.setdefault(key, default)
            return data
        except (FileNotFoundError, json.JSONDecodeError):
            return empty()

    # ---------- saving ----------

    def save(self, db: dict):
        with self.lock:
            if self.mode == "database":
                try:
                    self._save_db(db)
                    return
                except Exception as e:
                    self.error = f"{type(e).__name__}: {e}"[:300]
                    print(f"[storage] database write failed, keeping a JSON backup: {self.error}", flush=True)
                    try:
                        self.conn.rollback()
                    except Exception:
                        pass
                    try:
                        self._connect()   # fresh connection for next time
                    except Exception:
                        pass
            self._save_json(db)

    def _save_json(self, db: dict):
        """Write to a temporary file, then swap it in, so a crash never leaves a half-written file."""
        temp_file = self.data_file + ".tmp"
        with open(temp_file, "w", encoding="utf-8") as f:
            json.dump(db, f)
        os.replace(temp_file, self.data_file)

    def _save_db(self, db: dict):
        """Upsert the rows whose fingerprint changed and delete the rows that are gone."""
        changes = []   # (table, rows to upsert, keys to delete, new fingerprints)
        for table in TABLES:
            before = self.saved[table.name]
            now = {}
            upserts = []
            for key, record in table.rows(db):
                fingerprint = _fingerprint(record)
                now[key] = fingerprint
                if before.get(key) != fingerprint:
                    upserts.append((key, record))
            deletes = [key for key in before if key not in now]
            changes.append((table, upserts, deletes, now))

        if not any(upserts or deletes for _, upserts, deletes, _ in changes):
            return   # nothing changed

        cur = self.conn.cursor()
        try:
            # deletes first, children before parents (reverse table order)
            for table, _, deletes, _ in reversed(changes):
                for i in range(0, len(deletes), 500):
                    cur.execute(f"delete from {table.name} where {table.key} = any(%s)", (deletes[i:i + 500],))

            for table, upserts, _, _ in changes:
                if not upserts:
                    continue
                column_names = [table.key] + [column for column, _ in table.columns] + ["data"]
                placeholders = ", ".join(["%s"] * (len(column_names) - 1) + ["cast(%s as jsonb)"])
                updates = ", ".join(f"{c} = excluded.{c}" for c in column_names[1:]) + ", updated_at = now()"
                sql = (f"insert into {table.name} ({', '.join(column_names)}) values ({placeholders}) "
                       f"on conflict ({table.key}) do update set {updates}")
                values = [
                    (key, *[_column_value(record.get(field)) for _, field in table.columns], json.dumps(record, default=str))
                    for key, record in upserts
                ]
                cur.executemany(sql, values)
        finally:
            cur.close()
        self.conn.commit()

        for table, _, _, now in changes:
            self.saved[table.name] = now
        self.error = ""
