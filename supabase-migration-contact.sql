create table if not exists contact_messages (
  id bigint generated always as identity primary key,
  name text not null,
  email text not null,
  phone text,
  message text not null,
  created_at timestamptz not null default now()
);

alter table contact_messages add column if not exists organisation text;
alter table contact_messages add column if not exists enquiry text;
alter table contact_messages enable row level security;
