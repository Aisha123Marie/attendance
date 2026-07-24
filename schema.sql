-- Roll Call — Supabase schema
-- Run this in your Supabase project's SQL Editor (Dashboard > SQL Editor > New query).
-- Safe to re-run: uses "if not exists" / "or replace" where possible.

create extension if not exists "pgcrypto";

-- ---------- Tables ----------

create table if not exists subjects (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  created_at timestamptz not null default now()
);

create table if not exists students (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  subject_id uuid not null references subjects(id) on delete cascade,
  name text not null,
  phone text,
  notified_5 boolean not null default false,
  created_at timestamptz not null default now()
);

create table if not exists class_dates (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  subject_id uuid not null references subjects(id) on delete cascade,
  date date not null,
  created_at timestamptz not null default now(),
  unique (subject_id, date)
);

create table if not exists attendance (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  subject_id uuid not null references subjects(id) on delete cascade,
  student_id uuid not null references students(id) on delete cascade,
  date date not null,
  status text not null check (status in ('P','A','L')),
  created_at timestamptz not null default now(),
  unique (student_id, date)
);

create table if not exists notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  subject_id uuid not null references subjects(id) on delete cascade,
  student_id uuid not null references students(id) on delete cascade,
  subject_name text not null,
  student_name text not null,
  phone text,
  message text not null,
  created_at timestamptz not null default now()
);

-- ---------- Row Level Security ----------
-- Each table only exposes rows belonging to the logged-in user (auth.uid()).

alter table subjects enable row level security;
alter table students enable row level security;
alter table class_dates enable row level security;
alter table attendance enable row level security;
alter table notifications enable row level security;

drop policy if exists "subjects_owner" on subjects;
create policy "subjects_owner" on subjects
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "students_owner" on students;
create policy "students_owner" on students
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "class_dates_owner" on class_dates;
create policy "class_dates_owner" on class_dates
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "attendance_owner" on attendance;
create policy "attendance_owner" on attendance
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "notifications_owner" on notifications;
create policy "notifications_owner" on notifications
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- ---------- Indexes ----------

create index if not exists idx_students_subject on students(subject_id);
create index if not exists idx_class_dates_subject on class_dates(subject_id);
create index if not exists idx_attendance_subject on attendance(subject_id);
create index if not exists idx_attendance_student on attendance(student_id);
create index if not exists idx_notifications_user on notifications(user_id);
