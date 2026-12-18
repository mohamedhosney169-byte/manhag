
-- ---------------------------------------------------------------------------
-- 27) المرحلة 8: البث المباشر للحصة (Jitsi Meet)
--
--  المعلم من تبويب "جدول الحصص" بيضغط "ابدأ بث" → الباك إند بيعمل اسم غرفة
--  عشوائي (32 حرف) وكود دخول 6 أرقام، والكود بيتعرض للمعلم بس.
--  الطالب بيكتب الكود في صفحة الفصل → لو الكود صح واشتراكه ساري مع المعلم
--  بيفتح نفس الغرفة جوّه الصفحة (مش في تاب جديد).
--  إنهاء البث بيقفل الغرفة وبيبطّل الكود.
--  بنسجّل مين بدأ البث وامتى، ومين حضر وامتى، ومدة البث.
-- ---------------------------------------------------------------------------

create table if not exists public.live_sessions (
  id          uuid primary key default gen_random_uuid(),
  class_id    uuid not null references public.classes (id) on delete cascade,
  teacher_id  uuid not null references public.profiles (id) on delete cascade,
  room_name   text not null,
  access_code text not null,
  started_at  timestamptz not null default now(),
  ended_at    timestamptz,
  is_active   boolean not null default true
);

create unique index if not exists live_sessions_room_key on public.live_sessions (room_name);
create index if not exists live_sessions_class_idx on public.live_sessions (class_id, is_active);

create table if not exists public.live_attendance (
  session_id uuid not null references public.live_sessions (id) on delete cascade,
  user_id    uuid not null references public.profiles (id) on delete cascade,
  joined_at  timestamptz not null default now(),
  last_seen  timestamptz not null default now(),
  primary key (session_id, user_id)
);

alter table public.live_sessions enable row level security;
alter table public.live_attendance enable row level security;

drop policy if exists live_sessions_read on public.live_sessions;
create policy live_sessions_read on public.live_sessions
  for select to authenticated using (public.is_class_member(class_id));

drop policy if exists live_attendance_read on public.live_attendance;
create policy live_attendance_read on public.live_attendance
  for select to authenticated
  using (
    user_id = auth.uid()
    or exists (
      select 1 from public.live_sessions s
       where s.id = live_attendance.session_id
         and public.is_class_teacher(s.class_id)
    )
  );

-- هل الطالب عنده اشتراك ساري مع معلم الفصل؟
create or replace function public.student_has_live_subscription(p_class uuid, p_student uuid)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1
      from public.classes c
      join public.teacher_subscriptions ts
        on ts.teacher_id = c.teacher_id
       and ts.student_id = p_student
     where c.id = p_class
       and public.subscription_live(ts)
  );
$$;

grant execute on function public.student_has_live_subscription(uuid, uuid) to authenticated;

-- بدء بث: بيرجّع اسم الغرفة والكود للمعلم بس
create or replace function public.start_live_session(p_class uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid  uuid := auth.uid();
  v_room text;
  v_code text;
  v_id   uuid;
begin
  if v_uid is null then
    raise exception 'not_signed_in';
  end if;
  if not public.is_class_teacher(p_class) then
    raise exception 'not_teacher';
  end if;

  -- أي بث قديم لنفس الفصل يتقفل (كود واحد شغال في المرة)
  update public.live_sessions
     set is_active = false,
         ended_at = coalesce(ended_at, now())
   where class_id = p_class
     and is_active;

  v_room := 'manhag-'
         || substr(replace(gen_random_uuid()::text, '-', ''), 1, 16)
         || substr(replace(gen_random_uuid()::text, '-', ''), 1, 16);
  v_code := lpad(((floor(random() * 900000) + 100000)::int)::text, 6, '0');

  insert into public.live_sessions (class_id, teacher_id, room_name, access_code)
  values (p_class, v_uid, v_room, v_code)
  returning id into v_id;

  return jsonb_build_object(
    'sessionId', v_id,
    'room', v_room,
    'code', v_code,
    'startedAt', now()
  );
end;
$$;

grant execute on function public.start_live_session(uuid) to authenticated;

-- إنهاء بث: يقفل الغرفة ويبطّل الكود
create or replace function public.end_live_session(p_session uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_s   public.live_sessions;
begin
  if v_uid is null then
    raise exception 'not_signed_in';
  end if;

  select * into v_s from public.live_sessions where id = p_session;
  if v_s.id is null then
    raise exception 'session_not_found';
  end if;
  if v_s.teacher_id <> v_uid and not public.is_class_teacher(v_s.class_id) then
    raise exception 'not_teacher';
  end if;

  update public.live_sessions
     set is_active = false,
         ended_at = coalesce(ended_at, now())
   where id = p_session;

  return jsonb_build_object(
    'sessionId', p_session,
    'ended', true,
    'durationSec', greatest(0, extract(epoch from (now() - v_s.started_at))::int)
  );
end;
$$;

grant execute on function public.end_live_session(uuid) to authenticated;

-- حالة البث الحالي للفصل: المعلم بيشوف الكود، الطالب لأ
create or replace function public.live_session_status(p_class uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid     uuid := auth.uid();
  v_s       public.live_sessions;
  v_teacher boolean;
  v_member  boolean;
  v_sub     boolean;
begin
  if v_uid is null then
    raise exception 'not_signed_in';
  end if;
  if not public.is_class_member(p_class) then
    raise exception 'not_member';
  end if;

  v_teacher := public.is_class_teacher(p_class);
  v_member  := exists (
    select 1 from public.class_members m
     where m.class_id = p_class and m.student_id = v_uid
  );
  v_sub := v_member and public.student_has_live_subscription(p_class, v_uid);

  select * into v_s
    from public.live_sessions
   where class_id = p_class and is_active
   order by started_at desc
   limit 1;

  return jsonb_build_object(
    'active',    v_s.id is not null,
    'sessionId', v_s.id,
    'room',      case when v_teacher and v_s.id is not null then v_s.room_name else null end,
    'code',      case when v_teacher and v_s.id is not null then v_s.access_code else null end,
    'startedAt', v_s.started_at,
    'isTeacher', v_teacher,
    'hasSubscription', v_sub,
    'canJoinNow', v_teacher or v_sub
  );
end;
$$;

grant execute on function public.live_session_status(uuid) to authenticated;

-- دخول الطالب بالكود
create or replace function public.join_live_session(p_class uuid, p_code text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid    uuid := auth.uid();
  v_s      public.live_sessions;
  v_member boolean;
begin
  if v_uid is null then
    raise exception 'not_signed_in';
  end if;

  select * into v_s
    from public.live_sessions
   where class_id = p_class and is_active
   order by started_at desc
   limit 1;

  if v_s.id is null then
    raise exception 'no_active_stream';
  end if;

  if coalesce(btrim(p_code), '') <> v_s.access_code then
    raise exception 'bad_code';
  end if;

  v_member := exists (
    select 1 from public.class_members m
     where m.class_id = p_class and m.student_id = v_uid
  );

  if v_uid <> v_s.teacher_id and not public.is_class_teacher(p_class) then
    if not v_member then
      raise exception 'not_member';
    end if;
    if not public.student_has_live_subscription(p_class, v_uid) then
      raise exception 'no_subscription';
    end if;
  end if;

  insert into public.live_attendance (session_id, user_id)
  values (v_s.id, v_uid)
  on conflict (session_id, user_id) do update set last_seen = now();

  return jsonb_build_object(
    'sessionId', v_s.id,
    'room', v_s.room_name,
    'startedAt', v_s.started_at,
    'teacherId', v_s.teacher_id,
    'isTeacher', v_uid = v_s.teacher_id
  );
end;
$$;

grant execute on function public.join_live_session(uuid, text) to authenticated;

-- حضور الحصة (للمعلم)
create or replace function public.live_session_attendance(p_session uuid)
returns table (user_id uuid, full_name text, joined_at timestamptz, last_seen timestamptz)
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid   uuid := auth.uid();
  v_class uuid;
begin
  select class_id into v_class from public.live_sessions where id = p_session;
  if v_class is null then
    raise exception 'session_not_found';
  end if;
  if not public.is_class_teacher(v_class) then
    raise exception 'not_teacher';
  end if;

  return query
    select a.user_id,
           coalesce(nullif(p.full_name, ''), 'طالب')::text,
           a.joined_at,
           a.last_seen
      from public.live_attendance a
      left join public.profiles p on p.id = a.user_id
     where a.session_id = p_session
     order by a.joined_at;
end;
$$;

grant execute on function public.live_session_attendance(uuid) to authenticated;
