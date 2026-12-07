alter table contact_messages add column if not exists created_at timestamptz not null default now();
alter table contact_messages add column if not exists replied_at timestamptz;
alter table contact_messages add column if not exists status text not null default 'new';
alter table contact_messages add column if not exists read_at timestamptz;
update contact_messages set status = 'replied' where replied_at is not null and status = 'new';
create index if not exists contact_messages_created_idx on contact_messages (created_at desc);

do $$
declare id_type text;
begin
  select format_type(atttypid, atttypmod) into id_type
  from pg_attribute
  where attrelid = 'contact_messages'::regclass and attname = 'id';

  execute format(
    'create table if not exists contact_replies (
       id bigint generated always as identity primary key,
       message_id %s not null references contact_messages(id) on delete cascade,
       subject text,
       body text not null,
       sent_by text not null default ''Admin'',
       provider_id text,
       created_at timestamptz not null default now()
     )', id_type);
end $$;

create index if not exists contact_replies_message_idx on contact_replies (message_id, created_at);
alter table contact_replies enable row level security;
