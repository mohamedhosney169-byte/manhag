
-- ---------------------------------------------------------------------------
-- 31) المرحلة 11: الحضور والغياب + تصحيح الواجبات
--
--  الحضور: المعلم بيسجل حضور الفصل (حاضر/غائب/متأخر) لتاريخ معيّن أو لحصة،
--  ودخول الطالب البث بيتسجل حضور تلقائي في نفس الجدول.
--  التقارير: نسبة حضور كل طالب للمعلم، والطالب وولي أمره بيشوفوا سجلهم.
--  التصحيح: المعلم بيفتح تسليمات الواجب، يحط درجة وملاحظات، والطالب وولي
--  أمره بيشوفوا الدرجة.
-- ---------------------------------------------------------------------------
set check_function_bodies = off;

create table if not exists public.attendance (
  id         uuid primary key default gen_random_uuid(),
  class_id   uuid not null references public.classes (id) on delete cascade,
  session_id uuid references public.class_sessions (id) on delete set null,
  student_id uuid not null references public.profiles (id) on delete cascade,
  status     text not null default 'present',   -- present | late | absent
  note       text,
  marked_by  uuid references public.profiles (id) on delete set null,
  day        date not null default current_date,
  marked_at  timestamptz not null default now()
);

alter table public.attendance add column if not exists day date not null default current_date;

create unique index if not exists attendance_session_uidx
  on public.attendance (session_id, student_id) where session_id is not null;
create unique index if not exists attendance_day_uidx
  on public.attendance (class_id, student_id, day) where session_id is null;
create index if not exists attendance_class_idx on public.attendance (class_id, marked_at desc);
create index if not exists attendance_student_idx on public.attendance (student_id, marked_at desc);

alter table public.attendance enable row level security;

drop policy if exists attendance_read on public.attendance;
create policy attendance_read on public.attendance for select to authenticated
  using (
    student_id = auth.uid()
    or public.is_class_teacher(class_id)
    or public.is_manager()
    or exists (
      select 1 from public.parent_links pl
       where pl.parent_id = auth.uid() and pl.student_id = attendance.student_id and pl.status = 'active'
    )
  );

grant select on public.attendance to authenticated;

-- تسجيل/تعديل حضور مجموعة طلاب (المعلم) --------------------------------
create or replace function public.mark_attendance(
  p_class uuid,
  p_date date,
  p_rows jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid  uuid := auth.uid();
  v_row  jsonb;
  v_sid  uuid;
  v_st   text;
  v_note text;
  v_day  date;
  v_n    integer := 0;
begin
  if v_uid is null then
    raise exception 'not_signed_in';
  end if;
  if not public.is_class_teacher(p_class) then
    raise exception 'not_teacher';
  end if;
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' then
    raise exception 'rows_required';
  end if;

  v_day := coalesce(p_date, current_date);

  for v_row in select * from jsonb_array_elements(p_rows) loop
    v_sid := public.safe_uuid(v_row->>'studentId');
    v_st  := coalesce(v_row->>'status', 'present');
    v_note := nullif(btrim(coalesce(v_row->>'note', '')), '');

    if v_sid is null then continue; end if;
    if v_st not in ('present', 'late', 'absent') then
      raise exception 'invalid_status';
    end if;
    if not exists (
      select 1 from public.class_members m
       where m.class_id = p_class and m.student_id = v_sid
    ) then
      raise exception 'not_a_member';
    end if;

    insert into public.attendance (class_id, session_id, student_id, status, note, marked_by, day, marked_at)
    values (p_class, null, v_sid, v_st, v_note, v_uid, v_day, now())
    on conflict (class_id, student_id, day) where session_id is null
    do update set status = excluded.status,
                  note = excluded.note,
                  marked_by = excluded.marked_by,
                  marked_at = now();

    v_n := v_n + 1;
  end loop;

  return jsonb_build_object('saved', v_n, 'date', v_day);
end;
$$;

grant execute on function public.mark_attendance(uuid, date, jsonb) to authenticated;

-- حضور الفصل في يوم معيّن (للمعلم: كل الطلاب + حالتهم) -------------------
create or replace function public.class_attendance(p_class uuid, p_date date default current_date)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'not_signed_in';
  end if;
  if not public.is_class_member(p_class) then
    raise exception 'not_member';
  end if;

  return jsonb_build_object(
    'date', coalesce(p_date, current_date),
    'isTeacher', public.is_class_teacher(p_class),
    'students', coalesce((
      select jsonb_agg(jsonb_build_object(
               'studentId', m.student_id,
               'name', coalesce(nullif(p.full_name, ''), p.username),
               'status', a.status,
               'note', a.note,
               'markedAt', a.marked_at
             ) order by coalesce(nullif(p.full_name, ''), p.username))
        from public.class_members m
        join public.profiles p on p.id = m.student_id
        left join public.attendance a
          on a.class_id = p_class
         and a.student_id = m.student_id
         and a.session_id is null
         and a.day = coalesce(p_date, current_date)
       where m.class_id = p_class
    ), '[]'::jsonb)
  );
end;
$$;

grant execute on function public.class_attendance(uuid, date) to authenticated;

-- تقرير حضور الفصل: نسبة كل طالب --------------------------------------
create or replace function public.attendance_report(p_class uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'not_signed_in';
  end if;
  if not public.is_class_teacher(p_class) and not public.is_manager() then
    raise exception 'not_teacher';
  end if;

  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'studentId', x.student_id,
             'name', x.name,
             'present', x.present,
             'late', x.late,
             'absent', x.absent,
             'total', x.total,
             'percent', case when x.total = 0 then null
                             else round(((x.present + x.late)::numeric * 100) / x.total) end
           ) order by x.name)
      from (
        select m.student_id,
               coalesce(nullif(p.full_name, ''), p.username) as name,
               count(a.id) filter (where a.status = 'present') as present,
               count(a.id) filter (where a.status = 'late') as late,
               count(a.id) filter (where a.status = 'absent') as absent,
               count(a.id) as total
          from public.class_members m
          join public.profiles p on p.id = m.student_id
          left join public.attendance a on a.class_id = m.class_id and a.student_id = m.student_id
         where m.class_id = p_class
         group by m.student_id, p.full_name, p.username
      ) x
  ), '[]'::jsonb);
end;
$$;

grant execute on function public.attendance_report(uuid) to authenticated;

-- سجل حضور طالب واحد (الطالب نفسه / ولي أمره / معلمه / المدير) ----------
create or replace function public.student_attendance(p_student uuid default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid  uuid := auth.uid();
  v_who  uuid := coalesce(p_student, auth.uid());
  v_ok   boolean;
begin
  if v_uid is null then
    raise exception 'not_signed_in';
  end if;

  v_ok := v_who = v_uid
       or public.is_manager()
       or exists (select 1 from public.parent_links pl
                   where pl.parent_id = v_uid and pl.student_id = v_who and pl.status = 'active')
       or exists (select 1 from public.class_members m
                   join public.classes c on c.id = m.class_id
                  where m.student_id = v_who and c.teacher_id = v_uid);

  if not v_ok then
    raise exception 'not_allowed';
  end if;

  return jsonb_build_object(
    'summary', (
      select jsonb_build_object(
               'present', count(*) filter (where status = 'present'),
               'late', count(*) filter (where status = 'late'),
               'absent', count(*) filter (where status = 'absent'),
               'total', count(*),
               'percent', case when count(*) = 0 then null
                               else round((count(*) filter (where status in ('present','late')) * 100.0) / count(*)) end
             )
        from public.attendance where student_id = v_who
    ),
    'recent', coalesce((
      select jsonb_agg(jsonb_build_object(
               'classId', a.class_id,
               'className', c.name,
               'status', a.status,
               'note', a.note,
               'at', a.marked_at
             ) order by a.marked_at desc)
        from (
          select * from public.attendance
           where student_id = v_who order by marked_at desc limit 30
        ) a
        join public.classes c on c.id = a.class_id
    ), '[]'::jsonb)
  );
end;
$$;

grant execute on function public.student_attendance(uuid) to authenticated;

-- دخول البث بيتسجل حضور تلقائي ----------------------------------------
create or replace function public.mark_stream_attendance()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  insert into public.attendance (class_id, session_id, student_id, status, note, day, marked_at)
  select s.class_id, null, new.user_id, 'present', 'دخول البث', current_date, now()
    from public.live_sessions s
   where s.id = new.session_id
  on conflict (class_id, student_id, day) where session_id is null
  do update set status = case when public.attendance.status = 'absent' then 'present' else public.attendance.status end;
  return new;
end;
$$;

drop trigger if exists live_attendance_to_register on public.live_attendance;
create trigger live_attendance_to_register
  after insert on public.live_attendance
  for each row execute function public.mark_stream_attendance();

-- تصحيح الواجبات -------------------------------------------------------
create or replace function public.assignment_submissions_board(p_assignment uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid   uuid := auth.uid();
  v_class uuid;
  v_max   numeric;
begin
  if v_uid is null then
    raise exception 'not_signed_in';
  end if;

  select a.class_id, a.max_score into v_class, v_max from public.assignments a where a.id = p_assignment;
  if v_class is null then
    raise exception 'assignment_not_found';
  end if;
  if not public.is_class_teacher(v_class) and not public.is_manager() then
    raise exception 'not_teacher';
  end if;

  return jsonb_build_object(
    'assignmentId', p_assignment,
    'maxScore', v_max,
    'submissions', coalesce((
      select jsonb_agg(jsonb_build_object(
               'studentId', m.student_id,
               'name', coalesce(nullif(p.full_name, ''), p.username),
               'body', s.body,
               'filePath', s.file_path,
               'fileName', s.file_name,
               'submittedAt', s.submitted_at,
               'score', s.score,
               'feedback', s.feedback,
               'gradedAt', s.graded_at,
               'hasSubmission', s.assignment_id is not null
             ) order by coalesce(nullif(p.full_name, ''), p.username))
        from public.class_members m
        join public.profiles p on p.id = m.student_id
        left join public.assignment_submissions s
          on s.assignment_id = p_assignment and s.student_id = m.student_id
       where m.class_id = v_class
    ), '[]'::jsonb)
  );
end;
$$;

grant execute on function public.assignment_submissions_board(uuid) to authenticated;

create or replace function public.grade_submission(
  p_assignment uuid,
  p_student uuid,
  p_score numeric,
  p_feedback text
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid   uuid := auth.uid();
  v_class uuid;
  v_max   numeric;
  v_title text;
begin
  if v_uid is null then
    raise exception 'not_signed_in';
  end if;

  select a.class_id, a.max_score, a.title into v_class, v_max, v_title
    from public.assignments a where a.id = p_assignment;
  if v_class is null then
    raise exception 'assignment_not_found';
  end if;
  if not public.is_class_teacher(v_class) then
    raise exception 'not_teacher';
  end if;
  if p_score is null or p_score < 0 or p_score > coalesce(v_max, 10) then
    raise exception 'invalid_score';
  end if;
  if not exists (
    select 1 from public.assignment_submissions
     where assignment_id = p_assignment and student_id = p_student
  ) then
    raise exception 'no_submission';
  end if;

  update public.assignment_submissions
     set score = p_score,
         feedback = nullif(btrim(coalesce(p_feedback, '')), ''),
         graded_at = now(),
         status = 'graded'
   where assignment_id = p_assignment and student_id = p_student;

  insert into public.notifications (recipient_id, sender_id, actor_id, title, body, kind, link)
  values (p_student, v_uid, v_uid, 'واجبك اتصحح',
          'درجتك في «' || coalesce(v_title, 'واجب') || '»: ' || p_score::text || ' من ' || coalesce(v_max, 10)::text,
          'grade', 'student.html');

  return jsonb_build_object('ok', true, 'score', p_score);
end;
$$;

grant execute on function public.grade_submission(uuid, uuid, numeric, text) to authenticated;

-- إنشاء/تعديل واجب (المعلم) -------------------------------------------------
create or replace function public.save_assignment(
  p_class uuid,
  p_id uuid,
  p_title text,
  p_description text,
  p_due timestamptz,
  p_max numeric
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

  if p_id is null then
    insert into public.assignments (class_id, teacher_id, title, description, due_at, max_score)
    values (p_class, v_uid, btrim(p_title), nullif(btrim(coalesce(p_description, '')), ''),
            p_due, coalesce(p_max, 10))
    returning id into v_id;
  else
    update public.assignments
       set title = btrim(p_title),
           description = nullif(btrim(coalesce(p_description, '')), ''),
           due_at = p_due,
           max_score = coalesce(p_max, max_score)
     where id = p_id and class_id = p_class;
    v_id := p_id;
  end if;

  return jsonb_build_object('id', v_id);
end;
$$;

grant execute on function public.save_assignment(uuid, uuid, text, text, timestamptz, numeric) to authenticated;

-- قايمة واجبات الفصل مع عدد التسليمات --------------------------------------
create or replace function public.class_assignments(p_class uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'not_signed_in';
  end if;
  if not public.is_class_member(p_class) then
    raise exception 'not_member';
  end if;

  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'id', a.id,
             'title', a.title,
             'description', a.description,
             'dueAt', a.due_at,
             'maxScore', a.max_score,
             'submitted', (select count(*) from public.assignment_submissions s where s.assignment_id = a.id),
             'graded', (select count(*) from public.assignment_submissions s where s.assignment_id = a.id and s.graded_at is not null)
           ) order by a.created_at desc)
      from public.assignments a
     where a.class_id = p_class
  ), '[]'::jsonb);
end;
$$;

grant execute on function public.class_assignments(uuid) to authenticated;
