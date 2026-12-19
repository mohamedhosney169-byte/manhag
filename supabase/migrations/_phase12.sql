
-- ---------------------------------------------------------------------------
-- 33) المرحلة 13: الألعاب التعليمية التفاعلية
--
--  3 أنواع جاهزة: اختيار من متعدد (mcq)، توصيل (match)، ترتيب (order).
--  المعلم بيعمل لعبة من منشئ بسيط وينشرها للفصل، والطالب بيلعب ونتيجته
--  بتتسجل (درجة + تفاصيل المحاولة)، والمعلم بيشوف نتايج الفصل.
-- ---------------------------------------------------------------------------
set check_function_bodies = off;

create table if not exists public.games (
  id         uuid primary key default gen_random_uuid(),
  class_id   uuid not null references public.classes (id) on delete cascade,
  teacher_id uuid not null references public.profiles (id) on delete cascade,
  kind       text not null default 'mcq',      -- mcq | match | order
  title      text not null,
  data       jsonb not null default '{}'::jsonb,
  is_published boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists games_class_idx on public.games (class_id, updated_at desc);

alter table public.games enable row level security;

drop policy if exists games_read on public.games;
create policy games_read on public.games for select to authenticated
  using (
    public.is_class_teacher(class_id)
    or public.is_manager()
    or (is_published and public.is_class_member(class_id))
  );

grant select on public.games to authenticated;

create table if not exists public.game_results (
  id         uuid primary key default gen_random_uuid(),
  game_id    uuid not null references public.games (id) on delete cascade,
  student_id uuid not null references public.profiles (id) on delete cascade,
  score      numeric(6, 2) not null default 0,
  total      numeric(6, 2) not null default 0,
  detail     jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists game_results_game_idx on public.game_results (game_id, created_at desc);
create index if not exists game_results_student_idx on public.game_results (student_id, created_at desc);

alter table public.game_results enable row level security;

drop policy if exists game_results_read on public.game_results;
create policy game_results_read on public.game_results for select to authenticated
  using (
    student_id = auth.uid()
    or public.is_manager()
    or exists (
      select 1 from public.games g
       where g.id = game_id and public.is_class_teacher(g.class_id)
    )
    or exists (
      select 1 from public.parent_links pl
       where pl.parent_id = auth.uid() and pl.student_id = game_results.student_id and pl.status = 'active'
    )
  );

grant select on public.game_results to authenticated;

-- حفظ لعبة (إنشاء أو تعديل) — للمعلم
create or replace function public.save_game(
  p_class uuid,
  p_id uuid,
  p_kind text,
  p_title text,
  p_data jsonb,
  p_publish boolean
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_id  uuid;
begin
  if v_uid is null then
    raise exception 'not_signed_in';
  end if;
  if not public.is_class_teacher(p_class) then
    raise exception 'not_teacher';
  end if;
  if btrim(coalesce(p_title, '')) = '' then
    raise exception 'title_required';
  end if;
  if coalesce(p_kind, '') not in ('mcq', 'match', 'order') then
    raise exception 'invalid_kind';
  end if;

  if p_id is null then
    insert into public.games (class_id, teacher_id, kind, title, data, is_published)
    values (p_class, v_uid, p_kind, btrim(p_title), coalesce(p_data, '{}'::jsonb), coalesce(p_publish, false))
    returning id into v_id;
  else
    update public.games
       set kind = p_kind,
           title = btrim(p_title),
           data = coalesce(p_data, data),
           is_published = coalesce(p_publish, is_published),
           updated_at = now()
     where id = p_id and class_id = p_class and teacher_id = v_uid;
    if not found then
      raise exception 'game_not_found';
    end if;
    v_id := p_id;
  end if;

  return jsonb_build_object('id', v_id);
end;
$$;

grant execute on function public.save_game(uuid, uuid, text, text, jsonb, boolean) to authenticated;

create or replace function public.delete_game(p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid   uuid := auth.uid();
  v_class uuid;
begin
  if v_uid is null then
    raise exception 'not_signed_in';
  end if;

  select class_id into v_class from public.games where id = p_id;
  if v_class is null then
    raise exception 'game_not_found';
  end if;
  if not public.is_class_teacher(v_class) then
    raise exception 'not_teacher';
  end if;

  delete from public.games where id = p_id;
  return jsonb_build_object('deleted', true);
end;
$$;

grant execute on function public.delete_game(uuid) to authenticated;

-- ألعاب الفصل (المعلم: الكل، الطالب: المنشور بس)
create or replace function public.class_games(p_class uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid     uuid := auth.uid();
  v_teacher boolean;
begin
  if v_uid is null then
    raise exception 'not_signed_in';
  end if;
  if not public.is_class_member(p_class) then
    raise exception 'not_member';
  end if;

  v_teacher := public.is_class_teacher(p_class);

  return jsonb_build_object(
    'isTeacher', v_teacher,
    'games', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', g.id,
               'kind', g.kind,
               'title', g.title,
               'data', g.data,
               'isPublished', g.is_published,
               'plays', (select count(*) from public.game_results r where r.game_id = g.id),
               'myBest', (select max(r.score) from public.game_results r
                           where r.game_id = g.id and r.student_id = v_uid),
               'updatedAt', g.updated_at
             ) order by g.updated_at desc)
        from public.games g
       where g.class_id = p_class
         and (v_teacher or g.is_published)
    ), '[]'::jsonb)
  );
end;
$$;

grant execute on function public.class_games(uuid) to authenticated;

-- تسجيل نتيجة محاولة (الطالب)
create or replace function public.submit_game_result(
  p_game uuid,
  p_score numeric,
  p_total numeric,
  p_detail jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid   uuid := auth.uid();
  v_game  public.games;
  v_id    uuid;
begin
  if v_uid is null then
    raise exception 'not_signed_in';
  end if;

  select * into v_game from public.games where id = p_game;
  if v_game.id is null then
    raise exception 'game_not_found';
  end if;
  if not public.is_class_member(v_game.class_id) then
    raise exception 'not_member';
  end if;
  if not v_game.is_published and not public.is_class_teacher(v_game.class_id) then
    raise exception 'game_not_published';
  end if;
  if p_score is null or p_total is null or p_total <= 0 or p_score < 0 or p_score > p_total then
    raise exception 'invalid_score';
  end if;

  insert into public.game_results (game_id, student_id, score, total, detail)
  values (p_game, v_uid, p_score, p_total, coalesce(p_detail, '{}'::jsonb))
  returning id into v_id;

  return jsonb_build_object('id', v_id, 'score', p_score, 'total', p_total);
end;
$$;

grant execute on function public.submit_game_result(uuid, numeric, numeric, jsonb) to authenticated;

-- نتايج لعبة للفصل (للمعلم)
create or replace function public.game_results_board(p_game uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid   uuid := auth.uid();
  v_class uuid;
begin
  if v_uid is null then
    raise exception 'not_signed_in';
  end if;

  select class_id into v_class from public.games where id = p_game;
  if v_class is null then
    raise exception 'game_not_found';
  end if;
  if not public.is_class_teacher(v_class) and not public.is_manager() then
    raise exception 'not_teacher';
  end if;

  return jsonb_build_object(
    'plays', (select count(*) from public.game_results where game_id = p_game),
    'students', (select count(distinct student_id) from public.game_results where game_id = p_game),
    'average', (select round(avg((score / nullif(total, 0)) * 100), 1) from public.game_results where game_id = p_game),
    'rows', coalesce((
      select jsonb_agg(jsonb_build_object(
               'studentId', x.student_id,
               'name', x.name,
               'score', x.score,
               'total', x.total,
               'at', x.created_at
             ) order by x.created_at desc)
        from (
          select r.student_id,
                 coalesce(nullif(p.full_name, ''), p.username) as name,
                 r.score, r.total, r.created_at
            from public.game_results r
            join public.profiles p on p.id = r.student_id
           where r.game_id = p_game
           order by r.created_at desc
           limit 50
        ) x
    ), '[]'::jsonb)
  );
end;
$$;

grant execute on function public.game_results_board(uuid) to authenticated;
