-- LinguaChat schema
-- Apply the complete script on new and existing installations.

begin;

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

create table if not exists profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  email text not null unique,
  full_name text,
  avatar_url text,
  language text not null default 'en',
  created_at timestamptz not null default now()
);

-- Username: unique handle used for search, similar to Instagram/Messenger.
alter table profiles add column if not exists username text;
create unique index if not exists profiles_username_lower_idx on profiles (lower(username));
do $$ begin
  alter table profiles add constraint profiles_username_format
    check (username is null or username ~ '^[a-zA-Z0-9_]{3,20}$');
exception when duplicate_object then null;
end $$;

create table if not exists conversations (
  id uuid primary key default gen_random_uuid(),
  created_by uuid references profiles (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table conversations add column if not exists last_deleted_message_id uuid;

create table if not exists conversation_members (
  conversation_id uuid not null references conversations (id) on delete cascade,
  user_id uuid not null references profiles (id) on delete cascade,
  primary key (conversation_id, user_id)
);

create table if not exists messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references conversations (id) on delete cascade,
  sender_id uuid not null references profiles (id),
  original_text text,
  original_language text,
  translated_text text,
  target_language text,
  created_at timestamptz not null default now()
);

-- Media sharing with optional translated captions.
alter table messages add column if not exists message_type text not null default 'text';
alter table messages add column if not exists media_url text;
alter table messages add column if not exists media_mime_type text;
alter table messages add column if not exists read_at timestamptz;

create index if not exists messages_conversation_history_idx
  on messages (conversation_id, created_at desc, id desc);
create index if not exists conversation_members_user_idx on conversation_members (user_id);

-- Keep conversations.updated_at current so the sidebar sorts by latest activity.
create or replace function touch_conversation_updated_at()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    update public.conversations set last_deleted_message_id = old.id where id = old.conversation_id;
    return old;
  end if;
  update public.conversations set updated_at = now(), last_deleted_message_id = null
  where id = new.conversation_id;
  return new;
end;
$$;

revoke execute on function public.touch_conversation_updated_at() from public, anon, authenticated;

drop trigger if exists messages_touch_conversation on messages;
create trigger messages_touch_conversation
  after insert or delete on messages
  for each row execute function touch_conversation_updated_at();

-- ---------------------------------------------------------------------------
-- Realtime
-- ---------------------------------------------------------------------------

do $$ begin
  alter publication supabase_realtime add table messages;
exception when duplicate_object then null;
end $$;
do $$ begin
  alter publication supabase_realtime add table conversation_members;
exception when duplicate_object then null;
end $$;
do $$ begin
  alter publication supabase_realtime add table conversations;
exception when duplicate_object then null;
end $$;

-- ---------------------------------------------------------------------------
-- Row Level Security
-- ---------------------------------------------------------------------------

alter table profiles enable row level security;
alter table conversations enable row level security;
alter table conversation_members enable row level security;
alter table messages enable row level security;

-- Direct profile reads are limited to the signed-in user's own profile.
drop policy if exists "profiles_select_authenticated" on profiles;
drop policy if exists "profiles_select_self" on profiles;
create policy "profiles_select_self" on profiles
  for select to authenticated using (auth.uid() = id);

drop policy if exists "profiles_insert_self" on profiles;
create policy "profiles_insert_self" on profiles
  for insert to authenticated with check (
    id = (select auth.uid()) and email = lower((select auth.jwt()) ->> 'email')
  );

drop policy if exists "profiles_update_self" on profiles;
create policy "profiles_update_self" on profiles
  for update to authenticated using (id = (select auth.uid()))
  with check (id = (select auth.uid()) and email = lower((select auth.jwt()) ->> 'email'));

-- This membership check runs as the schema owner so policies on the membership
-- table can use it without querying themselves through RLS.
create or replace function public.is_conversation_member(conversation_uuid uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.conversation_members
    where conversation_id = conversation_uuid and user_id = (select auth.uid())
  );
$$;
revoke all on function public.is_conversation_member(uuid) from public, anon;
grant execute on function public.is_conversation_member(uuid) to authenticated;

drop policy if exists "conversations_select_member" on conversations;
create policy "conversations_select_member" on conversations
  for select to authenticated using (public.is_conversation_member(id));

drop policy if exists "conversations_insert_creator" on conversations;
drop policy if exists "conversation_members_insert" on conversation_members;
drop policy if exists "conversation_members_select_own" on conversation_members;
create policy "conversation_members_select_own" on conversation_members
  for select to authenticated using (public.is_conversation_member(conversation_id));

-- Messages: only conversation members can read or send.
drop policy if exists "messages_select_member" on messages;
create policy "messages_select_member" on messages
  for select to authenticated using (public.is_conversation_member(conversation_id));

drop policy if exists "messages_insert_member" on messages;
create policy "messages_insert_member" on messages
  for insert to authenticated with check (
    sender_id = auth.uid() and read_at is null
    and public.is_conversation_member(conversation_id)
  );

-- ---------------------------------------------------------------------------
-- Storage: chat-media bucket for shared photos/videos
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('chat-media', 'chat-media', true, 26214400, array['image/*', 'video/*', 'audio/*'])
on conflict (id) do update set
  file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

-- Files are stored under `${conversation_id}/...`. Only members of that
-- conversation may upload; the bucket is public for read so translated
-- chat partners (and anyone with the unguessable URL) can view the file.
drop policy if exists "chat_media_insert_member" on storage.objects;
create policy "chat_media_insert_member" on storage.objects
  for insert with check (
    bucket_id = 'chat-media'
    and exists (
      select 1 from conversation_members m
      where m.user_id = auth.uid()
        and m.conversation_id::text = (storage.foldername(name))[1]
    )
  );

-- Direct public file URLs work without granting Storage listing access.
drop policy if exists "chat_media_select_public" on storage.objects;

-- ---------------------------------------------------------------------------
-- v2 additions: reply-to, read receipts, audio, profile photos, deletion
-- ---------------------------------------------------------------------------

-- Reply-to support
alter table messages add column if not exists reply_to_id uuid references messages (id) on delete set null;

-- Allow audio as a message type (drop + recreate constraint to include 'audio')
alter table messages drop constraint if exists messages_type_check;
alter table messages add constraint messages_type_check
  check (message_type in ('text', 'image', 'video', 'audio'));

-- Profile photo (separate from Google avatar_url)
alter table profiles add column if not exists profile_photo_url text;

-- Allow senders to delete their own messages
drop policy if exists "messages_delete_sender" on messages;
create policy "messages_delete_sender" on messages
  for delete using (
    sender_id = auth.uid()
    and exists (
      select 1 from conversation_members m
      where m.conversation_id = messages.conversation_id and m.user_id = auth.uid()
    )
  );

-- Marking messages read goes through an RPC. Direct updates are denied.
drop policy if exists "messages_update_read" on messages;
revoke update on public.messages from anon, authenticated;

-- Profile photos storage bucket
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('profile-photos', 'profile-photos', true, 5242880, array['image/*'])
on conflict (id) do update set
  file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "profile_photos_insert_self" on storage.objects;
create policy "profile_photos_insert_self" on storage.objects
  for insert with check (
    bucket_id = 'profile-photos'
    and auth.uid()::text = (storage.foldername(name))[1]
  );

drop policy if exists "profile_photos_select_public" on storage.objects;


-- Exact lookup returns only the information needed to start a chat.
create or replace function public.find_chat_profile(handle text)
returns table (id uuid, username text, full_name text, avatar_url text, profile_photo_url text, language text)
language sql stable security definer set search_path = '' as $$
  select p.id, p.username, p.full_name, p.avatar_url, p.profile_photo_url, p.language
  from public.profiles p
  where (select auth.uid()) is not null
    and case when left(btrim(handle), 1) = '@' then lower(p.username) = lower(substr(btrim(handle), 2))
             when strpos(handle, '@') > 0 then p.email = lower(btrim(handle))
             else lower(p.username) = lower(btrim(handle)) end;
$$;

-- Both chat creation and membership changes commit together. Concurrent
-- callers for the same pair use the same lock and reuse the existing chat.
create or replace function public.start_direct_chat(friend_id uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  caller uuid := auth.uid();
  chat_id uuid;
begin
  if caller is null or friend_id is null or caller = friend_id then
    raise exception 'Choose another user to start a chat.' using errcode = '22023';
  end if;
  if not exists (select 1 from public.profiles where id = friend_id and username is not null)
     or not exists (select 1 from public.profiles where id = caller and username is not null) then
    raise exception 'Both users must finish setting up their profiles.' using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(
    least(caller, friend_id)::text || ':' || greatest(caller, friend_id)::text, 0
  ));

  select c.id into chat_id
  from public.conversations c
  join public.conversation_members a on a.conversation_id = c.id and a.user_id = caller
  join public.conversation_members b on b.conversation_id = c.id and b.user_id = friend_id
  where not exists (
    select 1 from public.conversation_members m
    where m.conversation_id = c.id and m.user_id not in (caller, friend_id)
  )
  order by c.updated_at desc, c.id desc
  limit 1;

  if chat_id is null then
    insert into public.conversations (created_by) values (caller) returning id into chat_id;
    insert into public.conversation_members (conversation_id, user_id)
    values (chat_id, caller), (chat_id, friend_id);
  end if;
  return chat_id;
end;
$$;

-- Return the inbox in one request. The latest-message lookup uses the same
-- index as history pagination and returns only one message per conversation.
create or replace function public.list_direct_chats()
returns table (id uuid, updated_at timestamptz, friend jsonb, last_message jsonb)
language sql stable security definer set search_path = '' as $$
  select c.id, c.updated_at,
    jsonb_build_object(
      'id', p.id, 'username', p.username, 'full_name', p.full_name,
      'avatar_url', p.avatar_url, 'profile_photo_url', p.profile_photo_url,
      'language', p.language
    ),
    to_jsonb(latest)
  from public.conversation_members mine
  join public.conversations c on c.id = mine.conversation_id
  join lateral (
    select member.user_id from public.conversation_members member
    where member.conversation_id = c.id and member.user_id <> mine.user_id
    order by member.user_id limit 1
  ) other on true
  join public.profiles p on p.id = other.user_id
  left join lateral (
    select m.id, m.sender_id, m.message_type, m.original_text, m.translated_text,
      m.target_language, m.created_at
    from public.messages m where m.conversation_id = c.id
    order by m.created_at desc, m.id desc limit 1
  ) latest on true
  where mine.user_id = (select auth.uid())
  order by c.updated_at desc, c.id desc;
$$;

create or replace function public.read_chat_messages(chat_id uuid, message_ids uuid[])
returns void language sql volatile security definer set search_path = '' as $$
  update public.messages
  set read_at = statement_timestamp()
  where conversation_id = chat_id
    and id = any(message_ids)
    and sender_id <> (select auth.uid())
    and read_at is null
    and public.is_conversation_member(chat_id);
$$;

revoke all on function public.find_chat_profile(text) from public, anon;
revoke all on function public.start_direct_chat(uuid) from public, anon;
revoke all on function public.list_direct_chats() from public, anon;
revoke all on function public.read_chat_messages(uuid, uuid[]) from public, anon;
grant execute on function public.find_chat_profile(text) to authenticated;
grant execute on function public.start_direct_chat(uuid) to authenticated;
grant execute on function public.list_direct_chats() to authenticated;
grant execute on function public.read_chat_messages(uuid, uuid[]) to authenticated;

create or replace function public.validate_message_reply()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.reply_to_id is not null and not exists (
    select 1 from public.messages parent
    where parent.id = new.reply_to_id and parent.conversation_id = new.conversation_id
  ) then
    raise exception 'The message you are replying to is no longer available.' using errcode = '23514';
  end if;
  return new;
end;
$$;

drop trigger if exists messages_validate_reply on public.messages;
create trigger messages_validate_reply
  before insert on public.messages
  for each row execute function public.validate_message_reply();

commit;
