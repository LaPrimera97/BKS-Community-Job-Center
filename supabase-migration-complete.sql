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

create table if not exists data_deletion_requests (
  id bigint generated always as identity primary key,
  user_email text,
  status text not null default 'pending',
  admin_note text,
  created_at timestamptz not null default now(),
  reviewed_at timestamptz,
  processing_started_at timestamptz,
  constraint data_deletion_requests_status_check
    check (status in ('pending', 'in_review', 'processing', 'fulfilled', 'declined', 'cancelled')),
  constraint data_deletion_requests_identity_check
    check ((status = 'fulfilled' and user_email is null) or
           (status <> 'fulfilled' and user_email is not null))
);
create unique index if not exists data_deletion_requests_active_user_idx
  on data_deletion_requests (lower(user_email))
  where status in ('pending', 'in_review', 'processing');
create index if not exists data_deletion_requests_status_created_idx
  on data_deletion_requests (status, created_at);
alter table data_deletion_requests enable row level security;

create table if not exists rate_limits (
  id bigint generated always as identity primary key,
  key text not null,
  created_at timestamptz not null default now()
);
create index if not exists rate_limits_key_created_idx on rate_limits (key, created_at);
create index if not exists rate_limits_created_at_idx on rate_limits (created_at);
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
create index if not exists upload_tickets_user_email_idx on upload_tickets (lower(user_email));
alter table upload_tickets enable row level security;
alter table upload_tickets add column if not exists folder_path text;
alter table contact_messages add column if not exists replied_at timestamptz;
create index if not exists contact_messages_replied_at_idx on contact_messages (replied_at, created_at);
create index if not exists applications_submitted_at_idx on applications (submitted_at);
create index if not exists application_events_created_at_idx on application_events (created_at);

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

create or replace function submit_application(
  p_nonce text,
  p_name text,
  p_id_number text,
  p_phone text,
  p_email text,
  p_gender text,
  p_consent_version text
)
returns bigint
language plpgsql
security definer
set search_path = public
as $$
declare
  ticket upload_tickets%rowtype;
  job_record jobs%rowtype;
  application_id bigint;
begin
  select * into ticket
  from upload_tickets
  where nonce = p_nonce
  for update;

  if not found or ticket.consumed_at is not null
      or ticket.created_at < now() - interval '30 minutes' then
    raise exception 'Upload session expired' using errcode = 'P0001';
  end if;

  if ticket.id_number is distinct from p_id_number
      or ticket.job_id is null
      or ticket.folder_path is null
      or p_name is null
      or length(trim(p_name)) not between 1 and 100
      or p_phone is null
      or p_phone !~ '^[0-9]{10}$'
      or p_gender is null
      or p_gender not in ('Male', 'Female')
      or p_consent_version is null then
    raise exception 'Application details are invalid' using errcode = 'P0001';
  end if;

  if ticket.user_email is not null and (
      not exists (
        select 1 from users
        where lower(email) = lower(ticket.user_email)
      )
      or exists (
        select 1 from data_deletion_requests
        where lower(user_email) = lower(ticket.user_email)
          and status in ('pending', 'in_review', 'processing')
      )
  ) then
    raise exception 'Account is unavailable for new applications' using errcode = 'P0001';
  end if;

  select * into job_record
  from jobs
  where id = ticket.job_id
  for share;

  if not found or job_record.status <> 'Open'
      or job_record.closing !~ '^\d{4}-\d{2}-\d{2}$'
      or job_record.closing::date < timezone('Africa/Johannesburg', now())::date then
    raise exception 'Position is no longer open' using errcode = 'P0001';
  end if;

  insert into applications (
    name, id_number, phone, email, user_email, gender, job_id,
    cv_url, id_url, residence_url, folder_url, status, consent_at, consent_version
  ) values (
    trim(p_name), p_id_number, p_phone, coalesce(p_email, ''),
    ticket.user_email, p_gender, ticket.job_id,
    ticket.cv_path, ticket.id_path, ticket.residence_path,
    ticket.folder_path, 'Pending', now(), p_consent_version
  ) returning id into application_id;

  insert into application_events (
    applicant_email, user_email, applicant_name, job_id, event_type, detail, triggered_by
  ) values (
    coalesce(p_email, ''), ticket.user_email, trim(p_name), ticket.job_id,
    'Submitted', 'Application submitted for: ' || job_record.title, 'Applicant'
  );

  update upload_tickets set consumed_at = now() where nonce = p_nonce;

  return application_id;
end;
$$;

create or replace function change_application_status(
  p_application_id bigint,
  p_status text
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  application applications%rowtype;
begin
  if p_status is null or p_status not in ('Pending', 'Reviewed', 'Shortlisted', 'Rejected') then
    raise exception 'Invalid application status' using errcode = 'P0001';
  end if;

  select * into application
  from applications
  where id = p_application_id
  for update;

  if not found then
    return false;
  end if;

  if application.status = p_status then
    return true;
  end if;

  update applications set status = p_status where id = p_application_id;

  insert into application_events (
    applicant_email, user_email, applicant_name, job_id, event_type, detail, triggered_by
  ) values (
    lower(application.email), application.user_email, application.name,
    application.job_id, 'StatusChanged', 'Status updated to: ' || p_status, 'Admin'
  );

  return true;
end;
$$;

create or replace function begin_data_deletion_request(p_request_id bigint)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  request_email text;
begin
  update data_deletion_requests
  set status = 'processing', processing_started_at = now()
  where id = p_request_id
    and (status in ('pending', 'in_review')
      or (status = 'processing' and processing_started_at < now() - interval '15 minutes'))
  returning user_email into request_email;

  if request_email is null then
    raise exception 'Deletion request is unavailable for processing' using errcode = 'P0001';
  end if;

  return request_email;
end;
$$;

create or replace function release_data_deletion_request(p_request_id bigint)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  released integer;
begin
  update data_deletion_requests
  set status = 'in_review', processing_started_at = null
  where id = p_request_id and status = 'processing';
  get diagnostics released = row_count;
  return released = 1;
end;
$$;

create or replace function complete_data_deletion_request(p_request_id bigint)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  deletion_request data_deletion_requests%rowtype;
begin
  select * into deletion_request
  from data_deletion_requests
  where id = p_request_id
  for update;

  if not found or deletion_request.status <> 'processing'
      or deletion_request.user_email is null then
    raise exception 'Deletion request is not being processed' using errcode = 'P0001';
  end if;

  delete from applications
  where lower(user_email) = lower(deletion_request.user_email);

  delete from application_events
  where lower(user_email) = lower(deletion_request.user_email);

  delete from upload_tickets
  where lower(user_email) = lower(deletion_request.user_email);

  delete from users
  where lower(email) = lower(deletion_request.user_email);

  update data_deletion_requests
  set user_email = null,
      status = 'fulfilled',
      admin_note = null,
      reviewed_at = now(),
      processing_started_at = null
  where id = p_request_id;

  return true;
end;
$$;

revoke all on function check_rate_limit(text, integer, integer) from public;
revoke all on function consume_upload_ticket(text) from public;
revoke all on function submit_application(text, text, text, text, text, text, text) from public;
revoke all on function change_application_status(bigint, text) from public;
revoke all on function begin_data_deletion_request(bigint) from public;
revoke all on function release_data_deletion_request(bigint) from public;
revoke all on function complete_data_deletion_request(bigint) from public;
grant execute on function check_rate_limit(text, integer, integer) to service_role;
grant execute on function consume_upload_ticket(text) to service_role;
grant execute on function submit_application(text, text, text, text, text, text, text) to service_role;
grant execute on function change_application_status(bigint, text) to service_role;
grant execute on function begin_data_deletion_request(bigint) to service_role;
grant execute on function release_data_deletion_request(bigint) to service_role;
grant execute on function complete_data_deletion_request(bigint) to service_role;

insert into storage.buckets (id, name, public)
values ('applications', 'applications', false)
on conflict (id) do update set public = false;
