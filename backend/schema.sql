-- ClassMind database schema (Supabase / PostgreSQL).
-- Already applied to the "classmind" Supabase project. Run this in the SQL editor only for a NEW project.
-- Every table keeps readable columns for browsing + the full record in `data` (jsonb).
create table if not exists users (
  email text primary key, name text not null, role text not null check (role in ('student','teacher')),
  class_name text, created_at timestamptz, data jsonb not null, updated_at timestamptz not null default now());
create table if not exists sessions (
  token text primary key, email text not null references users(email) on delete cascade,
  expires_at timestamptz, data jsonb not null, updated_at timestamptz not null default now());
create table if not exists password_resets (
  email text primary key references users(email) on delete cascade,
  expires_at timestamptz, data jsonb not null, updated_at timestamptz not null default now());
create table if not exists email_verifications (
  email text primary key references users(email) on delete cascade,
  expires_at timestamptz, data jsonb not null, updated_at timestamptz not null default now());
create table if not exists quizzes (
  id text primary key, subject text, owner text, source text, kind text, course_id text,
  created_at timestamptz, data jsonb not null, updated_at timestamptz not null default now());
create table if not exists tests (
  id text primary key, title text, class_name text, teacher text, status text, due_date date,
  quiz_id text, schedule_id text, week int, created_at timestamptz, data jsonb not null, updated_at timestamptz not null default now());
create table if not exists attempts (
  id text primary key, student text, subject text, score int, total int, quiz_id text, test_id text, course_id text,
  submitted_at timestamptz, data jsonb not null, updated_at timestamptz not null default now());
create table if not exists courses (
  id text primary key, owner text, subject text, created_at timestamptz, data jsonb not null, updated_at timestamptz not null default now());
create table if not exists notes (
  id text primary key, owner text, title text, created_at timestamptz, data jsonb not null, updated_at timestamptz not null default now());
create table if not exists schedules (
  id text primary key, teacher text, title text, class_name text, status text, next_run timestamptz,
  created_at timestamptz, data jsonb not null, updated_at timestamptz not null default now());

create table if not exists materials (
  id text primary key, teacher text, title text, class_name text,
  created_at timestamptz, data jsonb not null, updated_at timestamptz not null default now());

create table if not exists files (
  id text primary key, owner text, title text, kind text, subject text, class_name text,
  created_at timestamptz, data jsonb not null, updated_at timestamptz not null default now());

create table if not exists interviews (
  id text primary key, student text, mode text, subject text,
  created_at timestamptz, data jsonb not null, updated_at timestamptz not null default now());

create index if not exists interviews_student_idx on interviews(student);
create index if not exists files_class_idx on files(lower(class_name));
create index if not exists files_owner_idx on files(owner);
create index if not exists materials_class_idx on materials(lower(class_name));
create index if not exists attempts_student_idx on attempts(student);
create index if not exists attempts_test_idx on attempts(test_id);
create index if not exists tests_class_idx on tests(lower(class_name));
create index if not exists tests_teacher_idx on tests(teacher);
create index if not exists users_class_idx on users(lower(class_name));
create index if not exists schedules_due_idx on schedules(status, next_run);
create index if not exists sessions_email_idx on sessions(email);
create index if not exists courses_owner_idx on courses(owner);
create index if not exists notes_owner_idx on notes(owner);

-- Only the ClassMind backend (direct database connection) may read or write:
-- Row Level Security with no policies blocks Supabase's public API keys.
alter table users enable row level security;
alter table sessions enable row level security;
alter table password_resets enable row level security;
alter table email_verifications enable row level security;
alter table quizzes enable row level security;
alter table tests enable row level security;
alter table attempts enable row level security;
alter table courses enable row level security;
alter table notes enable row level security;
alter table schedules enable row level security;
alter table materials enable row level security;
alter table files enable row level security;
alter table interviews enable row level security;
