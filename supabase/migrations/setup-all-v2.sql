-- ملف واحد بيشغّل المرحلتين مع بعض: المرحلة 2 (أدوات المعلم) وبعدها المرحلة 3 (الطالب وولي الأمر والأرباح والجلسات).
-- الترتيب مهم: شغّله من أوله لآخره مرة واحدة في SQL Editor. آمن لو اتشغّل أكتر من مرة.

-- ============================================================================
--  منهاج — المرحلة 2: أدوات المعلم
--  ---------------------------------------------------------------------------
--  الصق الملف ده كله في Supabase ← SQL Editor ← New query ← Run
--  آمن لو اتشغّل أكتر من مرة (if not exists / drop policy if exists / create or replace).
--  بيعتمد على المرحلة 1 (profiles + is_manager). لو المرحلة 1 مش متشغّلة، شغّلها الأول.
--
--  الجداول: classes, class_members, units, lessons, materials, exams,
--           exam_questions, exam_assignments, class_sessions, notifications, messages
--  + bucket تخزين اسمه materials + سياسات RLS.
--
--  الصلاحيات كلها هنا في قاعدة البيانات، مش في صفحات الموقع.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 0) إضافات على المرحلة 1
-- ---------------------------------------------------------------------------
set check_function_bodies = off;

alter table public.profiles add column if not exists specialization text;

-- ---------------------------------------------------------------------------
-- 1) دوال مساعدة
-- ---------------------------------------------------------------------------

-- تحويل آمن لنص لـ uuid (بيرجّع null بدل ما يرمي خطأ)
create or replace function public.safe_uuid(p text)
returns uuid language plpgsql immutable as $$
begin
  return p::uuid;
exception when others then
  return null;
end;
$$;

-- كود دعوة عشوائي
create or replace function public.gen_invite_code()
returns text language sql volatile as $$
  select upper(substr(md5(random()::text || clock_timestamp()::text), 1, 6));
$$;

-- هل المستخدم الحالي معلم صاحب الفصل ده؟
create or replace function public.is_class_teacher(p_class uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists (
    select 1 from public.classes c
    where c.id = p_class and c.teacher_id = auth.uid()
  );
$$;

-- هل المستخدم الحالي عضو في الفصل (معلم صاحبه أو طالب مشترك)؟
create or replace function public.is_class_member(p_class uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists (
    select 1 from public.classes c where c.id = p_class and c.teacher_id = auth.uid()
  ) or exists (
    select 1 from public.class_members m where m.class_id = p_class and m.student_id = auth.uid()
  );
$$;

-- هل المستخدم الحالي معلم الطالب ده (في أي فصل)؟
create or replace function public.teaches_student(p_student uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists (
    select 1 from public.class_members m
    join public.classes c on c.id = m.class_id
    where m.student_id = p_student and c.teacher_id = auth.uid()
  );
$$;

-- ---------------------------------------------------------------------------
-- 2) الجداول
-- ---------------------------------------------------------------------------

create table if not exists public.classes (
  id          uuid primary key default gen_random_uuid(),
  teacher_id  uuid not null references public.profiles (id) on delete cascade,
  name        text not null,
  description text,
  grade_level text,
  invite_code text not null unique default public.gen_invite_code(),
  is_active   boolean not null default true,
  created_at  timestamptz not null default now()
);

create table if not exists public.class_members (
  class_id   uuid not null references public.classes (id) on delete cascade,
  student_id uuid not null references public.profiles (id) on delete cascade,
  joined_at  timestamptz not null default now(),
  primary key (class_id, student_id)
);

create table if not exists public.units (
  id         uuid primary key default gen_random_uuid(),
  class_id   uuid not null references public.classes (id) on delete cascade,
  title      text not null,
  sort_order integer not null default 0,
  created_at timestamptz not null default now()
);

create table if not exists public.lessons (
  id           uuid primary key default gen_random_uuid(),
  class_id     uuid not null references public.classes (id) on delete cascade,
  unit_id      uuid references public.units (id) on delete cascade,
  title        text not null,
  content      text,
  sort_order   integer not null default 0,
  is_published boolean not null default true,
  created_at   timestamptz not null default now()
);

create table if not exists public.materials (
  id         uuid primary key default gen_random_uuid(),
  class_id   uuid not null references public.classes (id) on delete cascade,
  lesson_id  uuid references public.lessons (id) on delete set null,
  teacher_id uuid not null references public.profiles (id) on delete cascade,
  title      text not null,
  file_path  text not null,
  file_name  text,
  mime_type  text,
  size_bytes bigint,
  created_at timestamptz not null default now()
);

create table if not exists public.exams (
  id               uuid primary key default gen_random_uuid(),
  class_id         uuid not null references public.classes (id) on delete cascade,
  teacher_id       uuid not null references public.profiles (id) on delete cascade,
  title            text not null,
  description      text,
  opens_at         timestamptz,
  closes_at        timestamptz,
  duration_minutes integer,
  is_published     boolean not null default false,
  created_at       timestamptz not null default now()
);

create table if not exists public.exam_questions (
  id            uuid primary key default gen_random_uuid(),
  exam_id       uuid not null references public.exams (id) on delete cascade,
  question      text not null,
  options       jsonb not null default '[]'::jsonb,
  correct_index integer not null default 0,
  points        numeric(6, 2) not null default 1,
  sort_order    integer not null default 0
);

create table if not exists public.exam_assignments (
  exam_id      uuid not null references public.exams (id) on delete cascade,
  student_id   uuid not null references public.profiles (id) on delete cascade,
  assigned_at  timestamptz not null default now(),
  status       text not null default 'assigned',
  score        numeric(6, 2),
  submitted_at timestamptz,
  primary key (exam_id, student_id)
);

create table if not exists public.class_sessions (
  id          uuid primary key default gen_random_uuid(),
  class_id    uuid not null references public.classes (id) on delete cascade,
  teacher_id  uuid not null references public.profiles (id) on delete cascade,
  title       text not null,
  starts_at   timestamptz not null,
  ends_at     timestamptz,
  location    text,
  meeting_url text,
  status      text not null default 'scheduled',
  created_at  timestamptz not null default now()
);

create table if not exists public.notifications (
  id           uuid primary key default gen_random_uuid(),
  class_id     uuid references public.classes (id) on delete cascade,
  recipient_id uuid references public.profiles (id) on delete cascade,
  sender_id    uuid references public.profiles (id) on delete set null,
  title        text not null,
  body         text,
  kind         text not null default 'general',
  created_at   timestamptz not null default now(),
  read_at      timestamptz
);

create table if not exists public.messages (
  id           uuid primary key default gen_random_uuid(),
  class_id     uuid references public.classes (id) on delete cascade,
  sender_id    uuid not null references public.profiles (id) on delete cascade,
  recipient_id uuid references public.profiles (id) on delete cascade,
  body         text not null,
  created_at   timestamptz not null default now()
);

create index if not exists classes_teacher_idx on public.classes (teacher_id);
create index if not exists class_members_student_idx on public.class_members (student_id);
create index if not exists units_class_idx on public.units (class_id, sort_order);
create index if not exists lessons_class_idx on public.lessons (class_id, sort_order);
create index if not exists materials_lesson_idx on public.materials (lesson_id);
create index if not exists exams_class_idx on public.exams (class_id);
create index if not exists exam_questions_exam_idx on public.exam_questions (exam_id, sort_order);
create index if not exists sessions_class_idx on public.class_sessions (class_id, starts_at);
create index if not exists notifications_recipient_idx on public.notifications (recipient_id, created_at desc);
create index if not exists messages_class_idx on public.messages (class_id, created_at);
create index if not exists messages_recipient_idx on public.messages (recipient_id, created_at);

-- ---------------------------------------------------------------------------
-- 3) الصلاحيات (RLS)
-- ---------------------------------------------------------------------------
alter table public.classes          enable row level security;
alter table public.class_members    enable row level security;
alter table public.units            enable row level security;
alter table public.lessons          enable row level security;
alter table public.materials        enable row level security;
alter table public.exams            enable row level security;
alter table public.exam_questions   enable row level security;
alter table public.exam_assignments enable row level security;
alter table public.class_sessions   enable row level security;
alter table public.notifications    enable row level security;
alter table public.messages         enable row level security;

-- classes
drop policy if exists classes_select on public.classes;
create policy classes_select on public.classes for select to authenticated
  using (teacher_id = auth.uid() or public.is_class_member(id) or public.is_manager());

drop policy if exists classes_insert on public.classes;
create policy classes_insert on public.classes for insert to authenticated
  with check (teacher_id = auth.uid() and exists (
    select 1 from public.profiles p where p.id = auth.uid()
      and p.role in ('teacher', 'manager') and p.status = 'active'
  ));

drop policy if exists classes_update on public.classes;
create policy classes_update on public.classes for update to authenticated
  using (teacher_id = auth.uid() or public.is_manager())
  with check (teacher_id = auth.uid() or public.is_manager());

drop policy if exists classes_delete on public.classes;
create policy classes_delete on public.classes for delete to authenticated
  using (teacher_id = auth.uid() or public.is_manager());

-- class_members: المعلم يدير، الطالب يشوف اشتراكه
drop policy if exists class_members_select on public.class_members;
create policy class_members_select on public.class_members for select to authenticated
  using (student_id = auth.uid() or public.is_class_teacher(class_id) or public.is_manager());

drop policy if exists class_members_write on public.class_members;
create policy class_members_write on public.class_members for all to authenticated
  using (public.is_class_teacher(class_id) or public.is_manager())
  with check (public.is_class_teacher(class_id) or public.is_manager());

-- units / lessons
drop policy if exists units_select on public.units;
create policy units_select on public.units for select to authenticated
  using (public.is_class_member(class_id) or public.is_manager());

drop policy if exists units_write on public.units;
create policy units_write on public.units for all to authenticated
  using (public.is_class_teacher(class_id) or public.is_manager())
  with check (public.is_class_teacher(class_id) or public.is_manager());

drop policy if exists lessons_select on public.lessons;
create policy lessons_select on public.lessons for select to authenticated
  using (
    public.is_class_teacher(class_id) or public.is_manager()
    or (public.is_class_member(class_id) and is_published)
  );

drop policy if exists lessons_write on public.lessons;
create policy lessons_write on public.lessons for all to authenticated
  using (public.is_class_teacher(class_id) or public.is_manager())
  with check (public.is_class_teacher(class_id) or public.is_manager());

-- materials
drop policy if exists materials_select on public.materials;
create policy materials_select on public.materials for select to authenticated
  using (public.is_class_member(class_id) or public.is_manager());

drop policy if exists materials_write on public.materials;
create policy materials_write on public.materials for all to authenticated
  using (public.is_class_teacher(class_id) or public.is_manager())
  with check (public.is_class_teacher(class_id) or public.is_manager());

-- exams: الطالب بيشوف المنشور بس
drop policy if exists exams_select on public.exams;
create policy exams_select on public.exams for select to authenticated
  using (
    public.is_class_teacher(class_id) or public.is_manager()
    or (public.is_class_member(class_id) and is_published)
  );

drop policy if exists exams_write on public.exams;
create policy exams_write on public.exams for all to authenticated
  using (public.is_class_teacher(class_id) or public.is_manager())
  with check (public.is_class_teacher(class_id) or public.is_manager());

-- exam_questions: بيتبعوا صلاحية الاختبار
drop policy if exists exam_questions_select on public.exam_questions;
create policy exam_questions_select on public.exam_questions for select to authenticated
  using (exists (
    select 1 from public.exams e where e.id = exam_id
      and (public.is_class_teacher(e.class_id) or public.is_manager()
           or (public.is_class_member(e.class_id) and e.is_published))
  ));

drop policy if exists exam_questions_write on public.exam_questions;
create policy exam_questions_write on public.exam_questions for all to authenticated
  using (exists (
    select 1 from public.exams e where e.id = exam_id and public.is_class_teacher(e.class_id)
  ) or public.is_manager())
  with check (exists (
    select 1 from public.exams e where e.id = exam_id and public.is_class_teacher(e.class_id)
  ) or public.is_manager());

-- exam_assignments
create table if not exists public.parent_links (
  parent_id    uuid not null references public.profiles (id) on delete cascade,
  student_id   uuid not null references public.profiles (id) on delete cascade,
  status       text not null default 'pending',
  requested_at timestamptz not null default now(),
  approved_at  timestamptz,
  primary key (parent_id, student_id)
);

drop policy if exists exam_assignments_select on public.exam_assignments;
create policy exam_assignments_select on public.exam_assignments for select to authenticated
  using (student_id = auth.uid() or exists (
    select 1 from public.exams e where e.id = exam_id and public.is_class_teacher(e.class_id)
  ) or public.is_manager());

drop policy if exists exam_assignments_write on public.exam_assignments;
create policy exam_assignments_write on public.exam_assignments for all to authenticated
  using (exists (
    select 1 from public.exams e where e.id = exam_id and public.is_class_teacher(e.class_id)
  ) or public.is_manager())
  with check (exists (
    select 1 from public.exams e where e.id = exam_id and public.is_class_teacher(e.class_id)
  ) or public.is_manager());

-- class_sessions
drop policy if exists sessions_select on public.class_sessions;
create policy sessions_select on public.class_sessions for select to authenticated
  using (public.is_class_member(class_id) or public.is_manager());

drop policy if exists sessions_write on public.class_sessions;
create policy sessions_write on public.class_sessions for all to authenticated
  using (public.is_class_teacher(class_id) or public.is_manager())
  with check (public.is_class_teacher(class_id) or public.is_manager());

-- notifications: المستهدف أو كل أعضاء الفصل، والكتابة للمعلم
drop policy if exists notifications_select on public.notifications;
create policy notifications_select on public.notifications for select to authenticated
  using (
    recipient_id = auth.uid()
    or (recipient_id is null and class_id is not null and public.is_class_member(class_id))
    or sender_id = auth.uid()
    or public.is_manager()
  );

drop policy if exists notifications_insert on public.notifications;
create policy notifications_insert on public.notifications for insert to authenticated
  with check (
    sender_id = auth.uid()
    and (public.is_class_teacher(class_id) or public.is_manager())
  );

drop policy if exists notifications_delete on public.notifications;
create policy notifications_delete on public.notifications for delete to authenticated
  using (sender_id = auth.uid() or public.is_manager());

-- messages: دردشة الفصل + الرسائل الفردية
drop policy if exists messages_select on public.messages;
create policy messages_select on public.messages for select to authenticated
  using (
    sender_id = auth.uid()
    or recipient_id = auth.uid()
    or (recipient_id is null and class_id is not null and public.is_class_member(class_id))
    or public.is_manager()
  );

drop policy if exists messages_insert on public.messages;
create policy messages_insert on public.messages for insert to authenticated
  with check (
    sender_id = auth.uid()
    and (
      (class_id is not null and public.is_class_member(class_id))
      or (recipient_id is not null and (public.teaches_student(recipient_id) or recipient_id = auth.uid()))
    )
  );

drop policy if exists messages_delete on public.messages;
create policy messages_delete on public.messages for delete to authenticated
  using (sender_id = auth.uid() or public.is_manager());

-- ---------------------------------------------------------------------------
-- 4) الصلاحيات على الجداول
-- ---------------------------------------------------------------------------
grant select, insert, update, delete on public.classes, public.class_members, public.units,
  public.lessons, public.materials, public.exams, public.exam_questions,
  public.exam_assignments, public.class_sessions, public.notifications, public.messages
  to authenticated;

grant execute on function public.is_class_teacher(uuid) to authenticated;
grant execute on function public.is_class_member(uuid) to authenticated;
grant execute on function public.teaches_student(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 5) التخزين: bucket اسمه materials
--    مسار الملف: <class_id>/<teacher_uid>/<timestamp>-<file_name>
--    القراءة لأعضاء الفصل بس، والكتابة لمعلم الفصل بس.
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public)
values ('materials', 'materials', false)
on conflict (id) do nothing;

drop policy if exists materials_objects_read on storage.objects;
create policy materials_objects_read on storage.objects for select to authenticated
  using (
    bucket_id = 'materials'
    and public.is_class_member(public.safe_uuid((storage.foldername(name))[1]))
  );

drop policy if exists materials_objects_insert on storage.objects;
create policy materials_objects_insert on storage.objects for insert to authenticated
  with check (
    bucket_id = 'materials'
    and public.is_class_teacher(public.safe_uuid((storage.foldername(name))[1]))
    and (storage.foldername(name))[2] = auth.uid()::text
  );

drop policy if exists materials_objects_delete on storage.objects;
create policy materials_objects_delete on storage.objects for delete to authenticated
  using (
    bucket_id = 'materials'
    and (storage.foldername(name))[2] = auth.uid()::text
  );

-- ---------------------------------------------------------------------------
-- 6) التحديث اللحظي للدردشة والإشعارات (اختياري لكن مفيد)
-- ---------------------------------------------------------------------------
do $$
begin
  begin alter publication supabase_realtime add table public.messages; exception when duplicate_object then null; end;
  begin alter publication supabase_realtime add table public.notifications; exception when duplicate_object then null; end;
end $$;

-- ---------------------------------------------------------------------------
-- 7) إضافتين محتاجهم شاشة المعلم
-- ---------------------------------------------------------------------------

-- المعلم يقدر يقرأ ملفات طلابه (عشان تظهر أسماؤهم في قائمة الفصل)
drop policy if exists profiles_teacher_read_students on public.profiles;
create policy profiles_teacher_read_students on public.profiles for select to authenticated
  using (public.teaches_student(id));

-- البحث عن طالب بالإيميل أو اسم المستخدم عشان المعلم يضيفه بالفصل.
-- بترجّع بيانات محدودة (مش كل الملف)، وبس للمعلم/المدير.
create or replace function public.find_user_for_class(p_identifier text)
returns table (id uuid, full_name text, username text, email text, role public.user_role)
language sql stable security definer set search_path = public, pg_temp as $$
  select p.id, p.full_name, p.username, p.email, p.role
  from public.profiles p
  where (
      lower(p.email) = lower(trim(p_identifier))
      or lower(p.username) = lower(trim(p_identifier))
    )
    and p.role in ('student', 'parent')
    and p.status = 'active'
    and exists (
      select 1 from public.profiles me
      where me.id = auth.uid() and me.role in ('teacher', 'manager') and me.status = 'active'
    )
  limit 1;
$$;

grant execute on function public.find_user_for_class(text) to authenticated;

-- ============================================================================
--  منهاج — المرحلة 3: الطالب، ولي الأمر، أرباح المعلم، الجلسات والإشعارات
--  ---------------------------------------------------------------------------
--  الصق الملف كله في Supabase ← SQL Editor ← Run
--  آمن لو اتشغّل أكتر من مرة. بيعتمد على المرحلتين 1 و2.
--
--  الجديد:
--    assignments / assignment_submissions      الواجبات وتسليمها
--    exam_attempts + submit_exam()             حل الاختبارات وتصحيح تلقائي في القاعدة
--    parent_links + دوال الربط                 ربط ولي الأمر بالطالب
--    platform_settings (أعمدة عمولة)           نسبة المعلم / المنصة
--    teacher_earnings()                        أرباح المعلم
--    login_sessions                            سجل الجلسات
--    notifications (تحديث مقروء)               تعليم الإشعار كمقروء
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1) الواجبات
-- ---------------------------------------------------------------------------
create table if not exists public.assignments (
  id          uuid primary key default gen_random_uuid(),
  class_id    uuid not null references public.classes (id) on delete cascade,
  teacher_id  uuid not null references public.profiles (id) on delete cascade,
  lesson_id   uuid references public.lessons (id) on delete set null,
  title       text not null,
  description text,
  due_at      timestamptz,
  max_score   numeric(6, 2) not null default 10,
  created_at  timestamptz not null default now()
);

create table if not exists public.assignment_submissions (
  assignment_id uuid not null references public.assignments (id) on delete cascade,
  student_id    uuid not null references public.profiles (id) on delete cascade,
  body          text,
  file_path     text,
  file_name     text,
  submitted_at  timestamptz not null default now(),
  score         numeric(6, 2),
  feedback      text,
  graded_at     timestamptz,
  status        text not null default 'submitted',
  primary key (assignment_id, student_id)
);

create index if not exists assignments_class_idx on public.assignments (class_id, created_at desc);
create index if not exists submissions_student_idx on public.assignment_submissions (student_id);

alter table public.assignments enable row level security;
alter table public.assignment_submissions enable row level security;

drop policy if exists assignments_select on public.assignments;
create policy assignments_select on public.assignments for select to authenticated
  using (public.is_class_member(class_id) or public.is_manager());

drop policy if exists assignments_write on public.assignments;
create policy assignments_write on public.assignments for all to authenticated
  using (public.is_class_teacher(class_id) or public.is_manager())
  with check (public.is_class_teacher(class_id) or public.is_manager());

drop policy if exists submissions_select on public.assignment_submissions;
create policy submissions_select on public.assignment_submissions for select to authenticated
  using (
    student_id = auth.uid()
    or public.is_manager()
    or exists (select 1 from public.assignments a
               where a.id = assignment_id and public.is_class_teacher(a.class_id))
    or exists (select 1 from public.parent_links pl
               where pl.parent_id = auth.uid() and pl.student_id = assignment_submissions.student_id
                 and pl.status = 'approved')
  );

-- الطالب يسلّم لنفسه فقط، والمعلم يصحح
drop policy if exists submissions_insert on public.assignment_submissions;
create policy submissions_insert on public.assignment_submissions for insert to authenticated
  with check (
    student_id = auth.uid()
    and exists (select 1 from public.assignments a
                where a.id = assignment_id and public.is_class_member(a.class_id))
  );

drop policy if exists submissions_update on public.assignment_submissions;
create policy submissions_update on public.assignment_submissions for update to authenticated
  using (
    public.is_manager()
    or exists (select 1 from public.assignments a
               where a.id = assignment_id and public.is_class_teacher(a.class_id))
  )
  with check (
    public.is_manager()
    or exists (select 1 from public.assignments a
               where a.id = assignment_id and public.is_class_teacher(a.class_id))
  );

-- ---------------------------------------------------------------------------
-- 2) حل الاختبارات + تصحيح تلقائي (التصحيح جوه القاعدة، مش في المتصفح)
-- ---------------------------------------------------------------------------
create table if not exists public.exam_attempts (
  exam_id      uuid not null references public.exams (id) on delete cascade,
  student_id   uuid not null references public.profiles (id) on delete cascade,
  answers      jsonb not null default '{}'::jsonb,
  score        numeric(6, 2) not null default 0,
  total_points numeric(6, 2) not null default 0,
  submitted_at timestamptz not null default now(),
  primary key (exam_id, student_id)
);

alter table public.exam_attempts enable row level security;

drop policy if exists exam_attempts_select on public.exam_attempts;
create policy exam_attempts_select on public.exam_attempts for select to authenticated
  using (
    student_id = auth.uid()
    or public.is_manager()
    or exists (select 1 from public.exams e where e.id = exam_id and public.is_class_teacher(e.class_id))
    or exists (select 1 from public.parent_links pl
               where pl.parent_id = auth.uid() and pl.student_id = exam_attempts.student_id
                 and pl.status = 'approved')
  );

-- التصحيح في القاعدة: بتراجع إجابات الطالب مقابل الأسئلة وبتكتب الدرجة.
create or replace function public.submit_exam(p_exam_id uuid, p_answers jsonb)
returns numeric
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_exam    public.exams;
  v_score   numeric := 0;
  v_total   numeric := 0;
  q         record;
  v_choice  int;
begin
  select * into v_exam from public.exams where id = p_exam_id;
  if v_exam.id is null then
    raise exception 'exam_not_found';
  end if;
  if not public.is_class_member(v_exam.class_id) then
    raise exception 'not_a_member';
  end if;
  if not v_exam.is_published then
    raise exception 'exam_not_published';
  end if;
  if v_exam.opens_at is not null and now() < v_exam.opens_at then
    raise exception 'exam_not_open';
  end if;
  if v_exam.closes_at is not null and now() > v_exam.closes_at then
    raise exception 'exam_closed';
  end if;
  if exists (select 1 from public.exam_attempts a where a.exam_id = p_exam_id and a.student_id = auth.uid()) then
    raise exception 'already_submitted';
  end if;

  for q in select * from public.exam_questions where exam_id = p_exam_id loop
    v_total := v_total + q.points;
    v_choice := nullif(p_answers ->> q.id::text, '')::int;
    if v_choice is not null and v_choice = q.correct_index then
      v_score := v_score + q.points;
    end if;
  end loop;

  insert into public.exam_attempts (exam_id, student_id, answers, score, total_points)
  values (p_exam_id, auth.uid(), coalesce(p_answers, '{}'::jsonb), v_score, v_total)
  on conflict (exam_id, student_id) do nothing;

  update public.exam_assignments
     set status = 'submitted', score = v_score, submitted_at = now()
   where exam_id = p_exam_id and student_id = auth.uid();

  return v_score;
end;
$$;

grant execute on function public.submit_exam(uuid, jsonb) to authenticated;

-- ---------------------------------------------------------------------------
-- 3) ربط ولي الأمر بالطالب
-- ---------------------------------------------------------------------------

create index if not exists parent_links_student_idx on public.parent_links (student_id);

alter table public.parent_links enable row level security;

drop policy if exists parent_links_select on public.parent_links;
create policy parent_links_select on public.parent_links for select to authenticated
  using (parent_id = auth.uid() or student_id = auth.uid() or public.is_manager());

drop policy if exists parent_links_insert on public.parent_links;
create policy parent_links_insert on public.parent_links for insert to authenticated
  with check (parent_id = auth.uid() and status = 'pending');

-- الموافقة: الطالب نفسه أو المدير (أو معلم الطالب)
drop policy if exists parent_links_update on public.parent_links;
create policy parent_links_update on public.parent_links for update to authenticated
  using (student_id = auth.uid() or public.is_manager() or public.teaches_student(student_id))
  with check (student_id = auth.uid() or public.is_manager() or public.teaches_student(student_id));

drop policy if exists parent_links_delete on public.parent_links;
create policy parent_links_delete on public.parent_links for delete to authenticated
  using (parent_id = auth.uid() or public.is_manager());

-- ولي الأمر يبعت طلب ربط باسم مستخدم الطالب أو بريده
create or replace function public.request_parent_link(p_identifier text)
returns table (student_id uuid, full_name text, status text)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_student public.profiles;
begin
  if auth.uid() is null then
    raise exception 'not_authenticated';
  end if;
  select * into v_student from public.profiles p
   where (lower(p.email) = lower(trim(p_identifier)) or lower(p.username) = lower(trim(p_identifier)))
     and p.role = 'student' and p.status = 'active'
   limit 1;
  if v_student.id is null then
    raise exception 'student_not_found';
  end if;

  insert into public.parent_links (parent_id, student_id, status)
  values (auth.uid(), v_student.id, 'pending')
  on conflict (parent_id, student_id) do nothing;

  return query
    select v_student.id, v_student.full_name, pl.status
    from public.parent_links pl
    where pl.parent_id = auth.uid() and pl.student_id = v_student.id;
end;
$$;

grant execute on function public.request_parent_link(text) to authenticated;

-- ---------------------------------------------------------------------------
-- 4) عمولة المعلم وأرباحه
-- ---------------------------------------------------------------------------
alter table public.platform_settings add column if not exists commission_mode text not null default 'none';
alter table public.platform_settings add column if not exists commission_teacher_pct numeric(5, 2) not null default 0;

do $$ begin
  alter table public.platform_settings add constraint platform_settings_commission_mode_chk
    check (commission_mode in ('percent', 'none'));
exception when duplicate_object then null; end $$;

-- أرباح المعلم: حصة كل طالب مشترك في فصوله من الاشتراكات المدفوعة.
-- الطالب بيتحسب مرة واحدة للمعلم مهما كان له أكتر من فصل عنده.
create or replace function public.teacher_earnings()
returns table (
  students_count bigint,
  paying_students bigint,
  total_paid numeric,
  teacher_share numeric,
  platform_share numeric,
  commission_mode text,
  teacher_pct numeric
)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  with my_students as (
    select distinct m.student_id
    from public.class_members m
    join public.classes c on c.id = m.class_id
    where c.teacher_id = auth.uid()
  ),
  subs as (
    select s.*
    from public.subscriptions s
    join my_students ms on ms.student_id = s.user_id
    where s.status = 'active' and s.ends_on >= current_date
  ),
  cfg as (
    select coalesce(commission_mode, 'none') as mode,
           coalesce(commission_teacher_pct, 0) as pct
    from public.platform_settings where id = true
  )
  select
    (select count(*) from my_students)::bigint,
    (select count(distinct user_id) from subs)::bigint,
    coalesce((select sum(paid_amount) from subs), 0),
    case when (select mode from cfg) = 'percent'
      then coalesce((select sum(paid_amount) from subs), 0) * (select pct from cfg) / 100
      else 0 end,
    case when (select mode from cfg) = 'percent'
      then coalesce((select sum(paid_amount) from subs), 0) - (coalesce((select sum(paid_amount) from subs), 0) * (select pct from cfg) / 100)
      else coalesce((select sum(paid_amount) from subs), 0) end,
    (select mode from cfg),
    (select pct from cfg);
$$;

grant execute on function public.teacher_earnings() to authenticated;

-- ---------------------------------------------------------------------------
-- 5) سجل الجلسات
-- ---------------------------------------------------------------------------
create table if not exists public.login_sessions (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references public.profiles (id) on delete cascade,
  device       text,
  user_agent   text,
  created_at   timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  revoked_at   timestamptz
);

create index if not exists login_sessions_user_idx on public.login_sessions (user_id, last_seen_at desc);

alter table public.login_sessions enable row level security;

drop policy if exists login_sessions_select on public.login_sessions;
create policy login_sessions_select on public.login_sessions for select to authenticated
  using (user_id = auth.uid() or public.is_manager());

drop policy if exists login_sessions_insert on public.login_sessions;
create policy login_sessions_insert on public.login_sessions for insert to authenticated
  with check (user_id = auth.uid());

drop policy if exists login_sessions_update on public.login_sessions;
create policy login_sessions_update on public.login_sessions for update to authenticated
  using (user_id = auth.uid() or public.is_manager())
  with check (user_id = auth.uid() or public.is_manager());

drop policy if exists login_sessions_delete on public.login_sessions;
create policy login_sessions_delete on public.login_sessions for delete to authenticated
  using (user_id = auth.uid() or public.is_manager());

-- ---------------------------------------------------------------------------
-- 6) الإشعارات: المستهدف يعلّم كمقروء
-- ---------------------------------------------------------------------------
drop policy if exists notifications_update_read on public.notifications;
create policy notifications_update_read on public.notifications for update to authenticated
  using (recipient_id = auth.uid())
  with check (recipient_id = auth.uid());

-- ---------------------------------------------------------------------------
-- 7) الصلاحيات
-- ---------------------------------------------------------------------------
grant select, insert, update, delete on public.assignments, public.assignment_submissions,
  public.exam_attempts, public.parent_links, public.login_sessions to authenticated;

-- ---------------------------------------------------------------------------
-- 8) إضافات صغيرة محتاجها الموقع
-- ---------------------------------------------------------------------------

-- الطالب يقدر يقرأ اسم معلمه (لعرض «معلم الفصل»)
drop policy if exists profiles_student_read_teacher on public.profiles;
create policy profiles_student_read_teacher on public.profiles for select to authenticated
  using (exists (
    select 1 from public.classes c
    join public.class_members m on m.class_id = c.id
    where c.teacher_id = profiles.id and m.student_id = auth.uid()
  ));

-- ولي الأمر يقدر يقرأ ملف ابنه المعتمد
drop policy if exists profiles_parent_read_child on public.profiles;
create policy profiles_parent_read_child on public.profiles for select to authenticated
  using (exists (
    select 1 from public.parent_links pl
    where pl.parent_id = auth.uid() and pl.student_id = profiles.id and pl.status = 'approved'
  ));

-- bucket لتسليم الواجبات: <class_id>/<student_uid>/<file>
insert into storage.buckets (id, name, public)
values ('submissions', 'submissions', false)
on conflict (id) do nothing;

drop policy if exists submissions_objects_insert on storage.objects;
create policy submissions_objects_insert on storage.objects for insert to authenticated
  with check (
    bucket_id = 'submissions'
    and public.is_class_member(public.safe_uuid((storage.foldername(name))[1]))
    and (storage.foldername(name))[2] = auth.uid()::text
  );

drop policy if exists submissions_objects_read on storage.objects;
create policy submissions_objects_read on storage.objects for select to authenticated
  using (
    bucket_id = 'submissions'
    and (
      (storage.foldername(name))[2] = auth.uid()::text
      or public.is_class_teacher(public.safe_uuid((storage.foldername(name))[1]))
      or public.is_manager()
    )
  );


-- ---------------------------------------------------------------------------
-- 9) طلبات الانضمام للفصول: الطالب يختار المعلم ويبعت طلب، والمعلم يوافق أو يرفض
--    ليه جدول جديد (join_requests) ومش عمود status على class_members؟
--    عشان is_class_member() هي اللي كل سياسات المحتوى بتعتمد عليها (دروس،
--    واجبات، اختبارات، ملفات). لو خزّنا الطلب المعلّق في class_members كان
--    الطالب هيشوف محتوى الفصل قبل الموافقة. كده الفصل ما بيفتحش غير بعد
--    الموافقة، والجداول والسياسات القديمة فضلت زي ما هي.
--    الإضافة والقرار بيتمّوا من خلال دوال (security definer)، مفيش insert
--    مباشر من المتصفح على الجدول.
-- ---------------------------------------------------------------------------
create table if not exists public.join_requests (
  id         uuid primary key default gen_random_uuid(),
  class_id   uuid not null references public.classes (id) on delete cascade,
  student_id uuid not null references public.profiles (id) on delete cascade,
  status     text not null default 'pending',
  message    text,
  created_at timestamptz not null default now(),
  decided_at timestamptz,
  decided_by uuid references public.profiles (id) on delete set null,
  unique (class_id, student_id)
);

do $$ begin
  alter table public.join_requests add constraint join_requests_status_chk
    check (status in ('pending', 'approved', 'rejected'));
exception when duplicate_object then null; end $$;

create index if not exists join_requests_class_idx on public.join_requests (class_id, status, created_at desc);
create index if not exists join_requests_student_idx on public.join_requests (student_id, created_at desc);

alter table public.join_requests enable row level security;

-- الطالب بيشوف طلباته، والمعلم بيشوف طلبات فصوله، والمدير بيشوف الكل
drop policy if exists join_requests_select on public.join_requests;
create policy join_requests_select on public.join_requests for select to authenticated
  using (student_id = auth.uid() or public.is_class_teacher(class_id) or public.is_manager());

-- الطالب يقدر يلغي طلبه
drop policy if exists join_requests_delete on public.join_requests;
create policy join_requests_delete on public.join_requests for delete to authenticated
  using (student_id = auth.uid() or public.is_manager());

grant select, delete on public.join_requests to authenticated;

-- قايمة المعلمين والفصول المتاحة للطالب.
-- بترجّع بيانات محدودة (اسم المعلم وتخصصه وفصوله) ومش بتفتح جدول classes
-- لكل المستخدمين، فكود الدعوة ووصف الفصول مش بيتسرّبوا.
create or replace function public.list_teachers_for_student()
returns table (
  teacher_uid    uuid,
  teacher_name   text,
  teacher_spec   text,
  active_classes integer,
  total_students integer,
  class_list     jsonb
)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select
    p.id,
    coalesce(nullif(p.full_name, ''), p.username, 'معلم'),
    coalesce(p.specialization, ''),
    (select count(*)::int from public.classes c where c.teacher_id = p.id and c.is_active),
    (select count(distinct m.student_id)::int
       from public.class_members m
       join public.classes c on c.id = m.class_id
      where c.teacher_id = p.id),
    coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', c.id,
               'name', c.name,
               'gradeLevel', coalesce(c.grade_level, ''),
               'studentsCount', (select count(*)::int from public.class_members m where m.class_id = c.id),
               'joined', exists (
                 select 1 from public.class_members m
                 where m.class_id = c.id and m.student_id = auth.uid()
               ),
               'requestStatus', (
                 select jr.status from public.join_requests jr
                 where jr.class_id = c.id and jr.student_id = auth.uid()
               )
             ) order by c.name)
      from public.classes c
      where c.teacher_id = p.id and c.is_active
    ), '[]'::jsonb)
  from public.profiles p
  where p.role = 'teacher' and p.status = 'active'
  order by 2;
$$;

grant execute on function public.list_teachers_for_student() to authenticated;

-- الطالب يبعت طلب انضمام لفصل
create or replace function public.request_class_join(p_class_id uuid, p_message text default null)
returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid     uuid := auth.uid();
  v_role    public.user_role;
  v_name    text;
  v_teacher uuid;
  v_class   text;
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;

  select role, coalesce(nullif(full_name, ''), username)
    into v_role, v_name
    from public.profiles where id = v_uid;

  if v_role is distinct from 'student' then
    raise exception 'not_a_student';
  end if;

  select teacher_id, name into v_teacher, v_class
    from public.classes
   where id = p_class_id and is_active;

  if v_teacher is null then
    raise exception 'class_not_found';
  end if;

  if exists (
    select 1 from public.class_members m
    where m.class_id = p_class_id and m.student_id = v_uid
  ) then
    raise exception 'already_member';
  end if;

  insert into public.join_requests (class_id, student_id, status, message)
  values (p_class_id, v_uid, 'pending', nullif(btrim(coalesce(p_message, '')), ''))
  on conflict (class_id, student_id) do update
     set status     = 'pending',
         message    = excluded.message,
         created_at = now(),
         decided_at = null,
         decided_by = null;

  insert into public.notifications (class_id, recipient_id, sender_id, title, body, kind)
  values (p_class_id, v_teacher, v_uid, 'طلب انضمام جديد',
          coalesce(v_name, 'طالب') || ' طلب الانضمام لفصل ' || coalesce(v_class, ''), 'join_request');

  return 'pending';
end;
$$;

grant execute on function public.request_class_join(uuid, text) to authenticated;

-- المعلم يوافق أو يرفض. الموافقة بتضيف الطالب في class_members فورًا.
create or replace function public.decide_join_request(p_request_id uuid, p_approve boolean default true)
returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_req     public.join_requests;
  v_teacher uuid;
  v_class   text;
begin
  if auth.uid() is null then
    raise exception 'not_authenticated';
  end if;

  select * into v_req from public.join_requests where id = p_request_id;
  if v_req.id is null then
    raise exception 'request_not_found';
  end if;

  select teacher_id, name into v_teacher, v_class
    from public.classes where id = v_req.class_id;

  if not (v_teacher = auth.uid() or public.is_manager()) then
    raise exception 'not_your_class';
  end if;

  if coalesce(p_approve, true) then
    insert into public.class_members (class_id, student_id)
    values (v_req.class_id, v_req.student_id)
    on conflict (class_id, student_id) do nothing;

    update public.join_requests
       set status = 'approved', decided_at = now(), decided_by = auth.uid()
     where id = p_request_id;

    insert into public.notifications (class_id, recipient_id, sender_id, title, body, kind)
    values (v_req.class_id, v_req.student_id, auth.uid(), 'تم قبول طلب الانضمام',
            'اتقبلت في فصل ' || coalesce(v_class, '') || ' — الفصل بقى في «فصولي».', 'join_request');

    return 'approved';
  end if;

  update public.join_requests
     set status = 'rejected', decided_at = now(), decided_by = auth.uid()
   where id = p_request_id;

  insert into public.notifications (class_id, recipient_id, sender_id, title, body, kind)
  values (v_req.class_id, v_req.student_id, auth.uid(), 'طلب الانضمام اترفض',
          'طلبك للانضمام لفصل ' || coalesce(v_class, '') || ' اترفض.', 'join_request');

  return 'rejected';
end;
$$;

grant execute on function public.decide_join_request(uuid, boolean) to authenticated;

-- قايمة الطلبات لصاحب الفصل (اسم الطالب وإيميله مش متاحين له قبل كده،
-- لأن profiles_teacher_read_students بيفتح لطلابه بس)
create or replace function public.list_join_requests(p_class_id uuid default null)
returns table (
  req_id         uuid,
  req_class_id   uuid,
  req_class_name text,
  req_student_id uuid,
  req_student    text,
  req_username   text,
  req_email      text,
  req_status     text,
  req_message    text,
  req_created_at timestamptz,
  req_decided_at timestamptz
)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select jr.id, jr.class_id, c.name, jr.student_id,
         coalesce(nullif(p.full_name, ''), p.username, 'طالب'),
         p.username, p.email, jr.status, jr.message, jr.created_at, jr.decided_at
  from public.join_requests jr
  join public.classes c on c.id = jr.class_id
  join public.profiles p on p.id = jr.student_id
  where (c.teacher_id = auth.uid() or public.is_manager())
    and (p_class_id is null or jr.class_id = p_class_id)
  order by case when jr.status = 'pending' then 0 else 1 end, jr.created_at desc;
$$;

grant execute on function public.list_join_requests(uuid) to authenticated;

set check_function_bodies = on;
