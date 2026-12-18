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
alter table public.profiles add column if not exists specialization text;

-- الدوال بتتكلم عن جداول بتتعمل بعدها في نفس الملف، فبنوقف تحقق بوستجريس من الجسم وقت الإنشاء.
set check_function_bodies = off;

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
  begin alter publication supabase_realtime add table public.messages; exception when duplicate_object or undefined_object then null; when others then raise warning 'realtime messages: %', sqlerrm; end;
  begin alter publication supabase_realtime add table public.notifications; exception when duplicate_object or undefined_object then null; when others then raise warning 'realtime notifications: %', sqlerrm; end;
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

-- إرجاع الإعداد الافتراضي بعد ما خلصنا
set check_function_bodies = on;
