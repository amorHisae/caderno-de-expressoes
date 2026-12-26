-- Caderno de Expressões v2: initial schema
-- See docs/data-design.md

------------------------------------------------------------------------------
-- audio_clips: one row per MP3. Immutable once written; reused by cache_key.
------------------------------------------------------------------------------
create table public.audio_clips (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null default auth.uid() references auth.users (id) on delete cascade,
  lang         text not null check (lang in ('pt-BR', 'ja-JP')),
  voice        text not null,
  text         text not null,
  cache_key    text,
  source       text not null check (source in ('tts', 'upload', 'migrated')),
  storage_path text not null,
  bytes        integer not null check (bytes > 0),
  created_at   timestamptz not null default now(),
  unique (user_id, id),
  unique (user_id, cache_key),
  check ((source = 'upload') = (cache_key is null))
);

------------------------------------------------------------------------------
-- expressions
------------------------------------------------------------------------------
create table public.expressions (
  id               uuid primary key default gen_random_uuid(),
  user_id          uuid not null default auth.uid() references auth.users (id) on delete cascade,
  portuguese       text not null check (btrim(portuguese) <> ''),
  japanese         text not null default '',
  note             text not null default '',
  group_name       text not null default '',
  selected         boolean not null default false,
  mastery          text not null default 'new' check (mastery in ('new', 'again', 'learned')),
  last_reviewed_at timestamptz,
  pt_audio_id      uuid,
  ja_audio_id      uuid,
  pt_audio_status  text not null default 'pending' check (pt_audio_status in ('pending', 'ready', 'failed')),
  ja_audio_status  text not null default 'none' check (ja_audio_status in ('none', 'pending', 'ready', 'failed')),
  sort_key         timestamptz not null default now(),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  deleted_at       timestamptz,
  unique (user_id, id),
  -- An expression may only point at its owner's clips.
  foreign key (user_id, pt_audio_id) references public.audio_clips (user_id, id) on delete set null (pt_audio_id),
  foreign key (user_id, ja_audio_id) references public.audio_clips (user_id, id) on delete set null (ja_audio_id)
);

create index expressions_user_updated_idx on public.expressions (user_id, updated_at);
create index expressions_user_sort_idx on public.expressions (user_id, sort_key);
create index expressions_pt_audio_idx on public.expressions (pt_audio_id);
create index expressions_ja_audio_idx on public.expressions (ja_audio_id);

------------------------------------------------------------------------------
-- review_logs: history of "De novo" / "Aprendi"
------------------------------------------------------------------------------
create table public.review_logs (
  id            bigint generated always as identity primary key,
  user_id       uuid not null default auth.uid() references auth.users (id) on delete cascade,
  expression_id uuid not null,
  rating        text not null check (rating in ('again', 'learned')),
  direction     text not null check (direction in ('ja-pt', 'pt-ja')),
  reviewed_at   timestamptz not null,
  created_at    timestamptz not null default now(),
  foreign key (user_id, expression_id) references public.expressions (user_id, id) on delete cascade
);

create index review_logs_expression_idx on public.review_logs (user_id, expression_id, reviewed_at);

------------------------------------------------------------------------------
-- Triggers on expressions
------------------------------------------------------------------------------
create function public.clip_is_upload(clip uuid)
returns boolean
language sql
stable
set search_path = ''
as $$
  select coalesce((select source = 'upload' from public.audio_clips where id = clip), false)
$$;

-- Keeps updated_at, ownership and audio status consistent:
--  * changing a text drops its generated audio (an uploaded MP3 is kept) and marks it pending
--  * a linked clip means ready; no Japanese text means none
create function public.expressions_before_write()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' then
    new.user_id    := old.user_id;
    new.created_at := old.created_at;
    new.updated_at := now();

    if new.portuguese is distinct from old.portuguese
       and new.pt_audio_id is not distinct from old.pt_audio_id
       and not public.clip_is_upload(old.pt_audio_id) then
      new.pt_audio_id := null;
      new.pt_audio_status := 'pending';
    end if;

    if new.japanese is distinct from old.japanese
       and new.ja_audio_id is not distinct from old.ja_audio_id
       and not public.clip_is_upload(old.ja_audio_id) then
      new.ja_audio_id := null;
      new.ja_audio_status := 'pending';
    end if;
  end if;

  if new.pt_audio_id is not null then
    new.pt_audio_status := 'ready';
  elsif new.pt_audio_status = 'ready' then
    new.pt_audio_status := 'pending';
  end if;

  if new.ja_audio_id is not null then
    new.ja_audio_status := 'ready';
  elsif btrim(new.japanese) = '' then
    new.ja_audio_status := 'none';
  elsif new.ja_audio_status in ('ready', 'none') then
    new.ja_audio_status := 'pending';
  end if;

  return new;
end
$$;

create trigger expressions_before_write
before insert or update on public.expressions
for each row execute function public.expressions_before_write();

------------------------------------------------------------------------------
-- Row level security: every row belongs to exactly one user
------------------------------------------------------------------------------
alter table public.audio_clips enable row level security;
alter table public.expressions enable row level security;
alter table public.review_logs enable row level security;

create policy "own clips: read" on public.audio_clips
  for select to authenticated using (user_id = (select auth.uid()));
create policy "own clips: add" on public.audio_clips
  for insert to authenticated with check (user_id = (select auth.uid()));
create policy "own clips: delete" on public.audio_clips
  for delete to authenticated using (user_id = (select auth.uid()));

create policy "own expressions: read" on public.expressions
  for select to authenticated using (user_id = (select auth.uid()));
create policy "own expressions: add" on public.expressions
  for insert to authenticated with check (user_id = (select auth.uid()));
create policy "own expressions: change" on public.expressions
  for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "own expressions: delete" on public.expressions
  for delete to authenticated using (user_id = (select auth.uid()));

create policy "own reviews: read" on public.review_logs
  for select to authenticated using (user_id = (select auth.uid()));
create policy "own reviews: add" on public.review_logs
  for insert to authenticated with check (user_id = (select auth.uid()));

revoke all on public.audio_clips, public.expressions, public.review_logs from anon;
grant select, insert, delete on public.audio_clips to authenticated;
grant select, insert, update, delete on public.expressions to authenticated;
grant select, insert on public.review_logs to authenticated;

------------------------------------------------------------------------------
-- Storage: private bucket, files under {user_id}/
------------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('audio', 'audio', false, 5242880, array['audio/mpeg']);

create policy "own audio files: read" on storage.objects
  for select to authenticated
  using (bucket_id = 'audio' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "own audio files: add" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'audio' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "own audio files: delete" on storage.objects
  for delete to authenticated
  using (bucket_id = 'audio' and (storage.foldername(name))[1] = (select auth.uid())::text);
