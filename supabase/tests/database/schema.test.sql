-- Runs inside one transaction and rolls back: nothing is left behind.
begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(23);

-- two throwaway users
insert into auth.users (id, email, aud, role, instance_id) values
  ('00000000-0000-4000-8000-00000000000a', 'test-a@example.invalid', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000'),
  ('00000000-0000-4000-8000-00000000000b', 'test-b@example.invalid', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000');

create function pg_temp.login(uid uuid) returns void language sql as $$
  select set_config('role', 'authenticated', true),
         set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
$$;

------------------------------------------------------------------ user A
select pg_temp.login('00000000-0000-4000-8000-00000000000a');

insert into expressions (id, portuguese, japanese, group_name)
values ('10000000-0000-4000-8000-000000000001', 'Tá na hora de sair.', 'そろそろ出かける時間だ。', 'Monólogo');
insert into expressions (id, portuguese)
values ('10000000-0000-4000-8000-000000000002', 'Não tem problema.');

select is((select user_id from expressions where id = '10000000-0000-4000-8000-000000000001'),
          '00000000-0000-4000-8000-00000000000a'::uuid, 'owner is filled from the login');
select is((select pt_audio_status || '/' || ja_audio_status from expressions where id = '10000000-0000-4000-8000-000000000001'),
          'pending/pending', 'new expression waits for both voices');
select is((select ja_audio_status from expressions where id = '10000000-0000-4000-8000-000000000002'),
          'none', 'no Japanese text means no Japanese voice');

insert into audio_clips (id, lang, voice, text, cache_key, source, storage_path, bytes) values
  ('20000000-0000-4000-8000-000000000001', 'pt-BR', 'pt-BR-Chirp3-HD-Laomedeia', 'Tá na hora de sair.', 'k-pt-1', 'tts',
   '00000000-0000-4000-8000-00000000000a/20000000-0000-4000-8000-000000000001.mp3', 9000),
  ('20000000-0000-4000-8000-000000000002', 'ja-JP', 'upload', 'そろそろ出かける時間だ。', null, 'upload',
   '00000000-0000-4000-8000-00000000000a/20000000-0000-4000-8000-000000000002.mp3', 9000);

update expressions set pt_audio_id = '20000000-0000-4000-8000-000000000001', ja_audio_id = '20000000-0000-4000-8000-000000000002'
where id = '10000000-0000-4000-8000-000000000001';
select is((select pt_audio_status || '/' || ja_audio_status from expressions where id = '10000000-0000-4000-8000-000000000001'),
          'ready/ready', 'linking clips marks them ready');

update expressions set note = 'Tá は Está の口語表現' where id = '10000000-0000-4000-8000-000000000001';
select is((select pt_audio_id from expressions where id = '10000000-0000-4000-8000-000000000001'),
          '20000000-0000-4000-8000-000000000001'::uuid, 'editing the note keeps the audio');

update expressions set portuguese = 'Tá na hora de ir.', japanese = 'そろそろ行く時間だ。'
where id = '10000000-0000-4000-8000-000000000001';
select is((select pt_audio_status from expressions where id = '10000000-0000-4000-8000-000000000001'),
          'pending', 'changing Portuguese drops the generated voice');
select ok((select pt_audio_id is null from expressions where id = '10000000-0000-4000-8000-000000000001'),
          'generated clip is unlinked');
select is((select ja_audio_id from expressions where id = '10000000-0000-4000-8000-000000000001'),
          '20000000-0000-4000-8000-000000000002'::uuid, 'an uploaded MP3 survives a text change');
select is((select count(*)::int from audio_clips), 2, 'unlinked clips stay for reuse');

select throws_ok($$ insert into audio_clips (lang, voice, text, cache_key, source, storage_path, bytes)
                   values ('pt-BR', 'pt-BR-Chirp3-HD-Laomedeia', 'x', 'k-pt-1', 'tts', 'a/b.mp3', 1) $$,
                 '23505', null, 'same cache key cannot be stored twice');
select throws_ok($$ update audio_clips set text = 'x' $$, '42501', null, 'clips cannot be changed');
select throws_ok($$ insert into expressions (portuguese) values ('   ') $$, '23514', null, 'Portuguese cannot be blank');

insert into review_logs (expression_id, rating, direction, reviewed_at)
values ('10000000-0000-4000-8000-000000000001', 'again', 'ja-pt', now());
select is((select count(*)::int from review_logs), 1, 'own review is recorded');

------------------------------------------------------------------ user B
select pg_temp.login('00000000-0000-4000-8000-00000000000b');

select is((select count(*)::int from expressions), 0, 'B sees none of A''s expressions');
select is((select count(*)::int from audio_clips), 0, 'B sees none of A''s clips');
select is((select count(*)::int from review_logs), 0, 'B sees none of A''s reviews');
update expressions set mastery = 'learned';
delete from expressions;
select throws_ok($$ insert into expressions (user_id, portuguese) values ('00000000-0000-4000-8000-00000000000a', 'x') $$,
                 '42501', null, 'B cannot write rows owned by A');
select throws_ok($$ insert into expressions (portuguese, pt_audio_id) values ('x', '20000000-0000-4000-8000-000000000001') $$,
                 '23503', null, 'B cannot link A''s clip');
select throws_ok($$ insert into review_logs (expression_id, rating, direction, reviewed_at)
                   values ('10000000-0000-4000-8000-000000000001', 'learned', 'ja-pt', now()) $$,
                 '23503', null, 'B cannot review A''s expression');

------------------------------------------------------------------ back to A
select pg_temp.login('00000000-0000-4000-8000-00000000000a');
select is((select count(*)::int from expressions), 2, 'B''s delete did not touch A''s expressions');
select is((select count(*)::int from expressions where mastery = 'learned'), 0, 'B''s update did not touch A''s expressions');

------------------------------------------------------------------ signed out
select set_config('role', 'anon', true), set_config('request.jwt.claims', '{"role":"anon"}', true);
select throws_ok($$ select * from expressions $$, '42501', null, 'signed-out visitors are refused');

------------------------------------------------------------------ storage
reset role;
select is((select public from storage.buckets where id = 'audio'), false, 'audio bucket is private');

select * from finish();
rollback;
