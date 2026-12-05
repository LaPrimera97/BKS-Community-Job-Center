-- Complete application schema migration
-- Run in the Supabase SQL editor once, then rerun as needed.

create table if not exists users (
  id bigint generated always as identity primary key,
  email text not null,
  password_hash text not null,
  full_name text not null default '',
  phone text not null default '',
  id_number text not null default '',
  last_login timestamptz,
  created_at timestamptz not null default now()
);
alter table users add column if not exists password_hash text;
alter table users add column if not exists full_name text default '';
alter table users add column if not exists phone text default '';
alter table users add column if not exists id_number text default '';
alter table users add column if not exists last_login timestamptz;
alter table users add column if not exists created_at timestamptz not null default now();
create unique index if not exists users_email_key on users (lower(email));
alter table users enable row level security;

create table if not exists jobs (
  id text primary key,
  title text not null,
  description text not null default '',
  requirements text not null default '',
  closing text not null default '',
  status text not null default 'Open',
  created_at timestamptz not null default now()
);
alter table jobs add column if not exists status text not null default 'Open';
alter table jobs drop constraint if exists jobs_status_check;
alter table jobs add constraint jobs_status_check check (status in ('Open', 'Closed'));
alter table jobs enable row level security;

create table if not exists applications (
  id bigint generated always as identity primary key,
  submitted_at timestamptz not null default now(),
  name text not null,
  id_number text not null,
  phone text not null,
  email text not null default '',
  user_email text,
  gender text,
  job_id text not null references jobs(id) on delete restrict,
  cv_url text,
  id_url text,
  residence_url text,
  folder_url text,
  status text not null default 'Pending',
  consent_at timestamptz,
  consent_version text
);
alter table applications add column if not exists user_email text;
alter table applications add column if not exists residence_url text;
alter table applications add column if not exists consent_at timestamptz;
alter table applications add column if not exists consent_version text;
alter table applications drop constraint if exists applications_status_check;
alter table applications add constraint applications_status_check
  check (status in ('Pending', 'Reviewed', 'Shortlisted', 'Rejected'));
alter table applications drop constraint if exists applications_gender_check;
alter table applications add constraint applications_gender_check
  check (gender is null or gender in ('Male', 'Female'));
create unique index if not exists applications_id_number_job_id_key
  on applications (id_number, job_id);
create index if not exists applications_user_email_idx on applications (lower(user_email));
create index if not exists applications_job_id_idx on applications (job_id);
alter table applications enable row level security;

create table if not exists application_events (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  applicant_email text not null default '',
  user_email text,
  applicant_name text not null default '',
  job_id text,
  event_type text not null,
  detail text not null default '',
  triggered_by text not null default ''
);
alter table application_events add column if not exists user_email text;
create index if not exists application_events_user_email_idx on application_events (lower(user_email));
create index if not exists application_events_job_id_idx on application_events (job_id);
alter table application_events enable row level security;

create table if not exists contact_messages (
  id bigint generated always as identity primary key,
  name text not null,
  organisation text not null default '',
  email text not null,
  enquiry text not null default '',
  phone text not null default '',
  message text not null,
  created_at timestamptz not null default now()
);
alter table contact_messages add column if not exists organisation text not null default '';
alter table contact_messages add column if not exists enquiry text not null default '';
alter table contact_messages enable row level security;

create table if not exists rate_limits (
  id bigint generated always as identity primary key,
  key text not null,
  created_at timestamptz not null default now()
);
create index if not exists rate_limits_key_created_idx on rate_limits (key, created_at);
alter table rate_limits enable row level security;

create table if not exists upload_tickets (
  nonce text primary key,
  cv_path text not null,
  id_path text not null,
  residence_path text not null,
  id_number text not null,
  job_id text not null,
  user_email text,
  consumed_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists upload_tickets_created_idx on upload_tickets (created_at);
alter table upload_tickets enable row level security;

create or replace function check_rate_limit(
  p_key text,
  p_max integer,
  p_window_seconds integer
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  hit_count integer;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_key, 0));

  delete from rate_limits
  where created_at < now() - interval '24 hours';

  select count(*) into hit_count
  from rate_limits
  where key = p_key
    and created_at >= now() - make_interval(secs => p_window_seconds);

  if hit_count >= p_max then
    return true;
  end;

  insert into rate_limits(key) values (p_key);
  return false;
end;
$$;

create or replace function consume_upload_ticket(p_nonce text)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  consumed integer;
begin
  update upload_tickets
  set consumed_at = now()
  where nonce = p_nonce
    and consumed_at is null
    and created_at >= now() - interval '30 minutes';
  get diagnostics consumed = row_count;
  return consumed = 1;
end;
$$;

revoke all on function check_rate_limit(text, integer, integer) from public;
revoke all on function consume_upload_ticket(text) from public;
grant execute on function check_rate_limit(text, integer, integer) to service_role;
grant execute on function consume_upload_ticket(text) to service_role;

insert into storage.buckets (id, name, public)
values ('applications', 'applications', false)
on conflict (id) do update set public = false;
