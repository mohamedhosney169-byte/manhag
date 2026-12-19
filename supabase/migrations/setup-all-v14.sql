-- منهاج: setup-all-v12.sql
-- ملف كامل للتهيئة أو التحديث. نفّذه مرة واحدة على المشروع المقصود.
begin;
-- ============================================================================
--  منهاج — مخطط قاعدة البيانات (المرحلة الأولى)
--  ---------------------------------------------------------------------------
--  طريقة الاستخدام:
--    1) افتح مشروعك في Supabase
--    2) من القائمة الجانبية: SQL Editor ← New query
--    3) الصق الملف ده كله ← Run
--    4) بعد ما تسجّل حسابك من الموقع، شغّل آخر بلوك (تحت) عشان تبقى مدير
--
--  الملف آمن لو شغّلته أكتر من مرة: بيستخدم if not exists و drop policy if exists.
--
--  ⚠️ الحماية الحقيقية للبيانات موجودة هنا في الملف ده (RLS + triggers)،
--  مش في صفحات الموقع. تعديل أي صفحة في الموقع لا يفتح أي صلاحية زيادة.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1) الأنواع (الأدوار والحالات)
-- ---------------------------------------------------------------------------
do $$ begin
  create type public.user_role as enum ('manager', 'teacher', 'student', 'parent');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.user_status as enum ('pending', 'active', 'suspended', 'rejected');
exception when duplicate_object then null; end $$;

-- ---------------------------------------------------------------------------
-- 2) الجداول
-- ---------------------------------------------------------------------------

-- ملف كل مستخدم. الصف بيتعمل تلقائيًا لحظة التسجيل (شوف trigger تحت).
create table if not exists public.profiles (
  id             uuid primary key references auth.users (id) on delete cascade,
  username       text not null unique,
  email          text not null,
  full_name      text not null default '',
  phone          text,
  bio            text,
  photo_url      text,
  role           public.user_role,                              -- null = لسه بدون دور
  status         public.user_status not null default 'pending',
  requested_role public.user_role,                              -- الدور اللي طلبه بنفسه
  prefs          jsonb not null default jsonb_build_object(
                   'notifyEmail', true,
                   'notifyPush', false,
                   'notifyAnnouncements', true,
                   'notifyGrades', true,
                   'lang', 'ar',
                   'theme', 'light'
                 ),
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);

-- طلبات الانضمام اللي المدير بيراجعها
create table if not exists public.role_requests (
  user_id        uuid primary key references public.profiles (id) on delete cascade,
  username       text not null,
  full_name      text not null default '',
  email          text,
  requested_role public.user_role not null,
  status         text not null default 'pending',   -- pending / approved / rejected
  created_at     timestamptz not null default now()
);

-- رسائل الدعم الفني
create table if not exists public.support_tickets (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid references public.profiles (id) on delete set null,
  subject    text not null,
  category   text default 'عام',
  message    text not null,
  status     text not null default 'open',
  created_at timestamptz not null default now()
);

create index if not exists profiles_role_idx on public.profiles (role);
create index if not exists profiles_status_idx on public.profiles (status);
create index if not exists support_tickets_user_idx on public.support_tickets (user_id);

-- ---------------------------------------------------------------------------
-- 3) دوال مساعدة
-- ---------------------------------------------------------------------------

-- هل المستخدم الحالي مدير نشط؟
create or replace function public.is_manager()
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1 from public.profiles p
    where p.id = auth.uid()
      and p.role = 'manager'
      and p.status = 'active'
  );
$$;

-- البحث عن بريد المستخدم باسم المستخدم (لازم للدخول باسم مستخدم بدل الإيميل).
-- بترجّع الإيميل فقط ومفيش أي بيانات تانية.
create or replace function public.email_for_username(p_username text)
returns text
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select p.email from public.profiles p
  where p.username = lower(trim(p_username))
  limit 1;
$$;

-- هل اسم المستخدم متاح؟ (بتتنادي أثناء التسجيل)
create or replace function public.username_available(p_username text)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select not exists (
    select 1 from public.profiles p
    where p.username = lower(trim(p_username))
  );
$$;

-- تحديث updated_at تلقائيًا
create or replace function public.touch_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists profiles_touch_updated_at on public.profiles;
create trigger profiles_touch_updated_at
  before update on public.profiles
  for each row execute function public.touch_updated_at();

-- ---------------------------------------------------------------------------
-- 4) حماية الأعمدة الحسّاسة
--    أي مستخدم عادي بيحاول يعدّل role أو status أو requested_role أو email
--    أو username في صفه — القيم دي بترجع لقيمها القديمة قبل الحفظ،
--    إلا لو اللي بيكتب مدير. الحماية دي في قاعدة البيانات نفسها،
--    فمهما عدّل في صفحات الموقع مش هيعرف يرقّي نفسه.
-- ---------------------------------------------------------------------------
create or replace function public.protect_profile_fields()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if public.is_manager() then
    return new;
  end if;

  new.role           := old.role;
  new.status         := old.status;
  new.requested_role := old.requested_role;
  new.email          := old.email;
  new.username       := old.username;
  new.created_at     := old.created_at;
  new.id             := old.id;
  return new;
end;
$$;

drop trigger if exists profiles_protect_fields on public.profiles;
create trigger profiles_protect_fields
  before update on public.profiles
  for each row execute function public.protect_profile_fields();

-- ---------------------------------------------------------------------------
-- 5) إنشاء الملف تلقائيًا عند التسجيل
--    البيانات بتيجي من الموقع داخل user_metadata وقت signUp.
-- ---------------------------------------------------------------------------
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_username  text;
  v_full_name text;
  v_phone     text;
  v_role      public.user_role;
begin
  v_username := lower(trim(coalesce(new.raw_user_meta_data ->> 'username', split_part(new.email, '@', 1))));
  v_full_name := coalesce(new.raw_user_meta_data ->> 'full_name', v_username);
  v_phone := nullif(trim(coalesce(new.raw_user_meta_data ->> 'phone', '')), '');

  if exists (select 1 from public.profiles where username = v_username) then
    raise exception 'username_taken' using errcode = '23505';
  end if;

  begin
    v_role := (new.raw_user_meta_data ->> 'requested_role')::public.user_role;
  exception when others then
    v_role := 'student';
  end;

  insert into public.profiles (id, username, email, full_name, phone, role, status, requested_role)
  values (new.id, v_username, new.email, v_full_name, v_phone, null, 'pending', v_role)
  on conflict (id) do nothing;

  if v_role is not null then
    insert into public.role_requests (user_id, username, full_name, email, requested_role)
    values (new.id, v_username, v_full_name, new.email, v_role)
    on conflict (user_id) do nothing;
  end if;

  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------------------------------------------------------------------------
-- 6) سياسات الصلاحيات (RLS) — القلب الأمني للمنصة
--    القاعدة: مفيش وصول إلا لو البوليسي دي سمحت.
-- ---------------------------------------------------------------------------
alter table public.profiles        enable row level security;
alter table public.role_requests   enable row level security;
alter table public.support_tickets enable row level security;

-- profiles: كل واحد يشوف ملفه، والمدير يشوف الكل
drop policy if exists profiles_select on public.profiles;
create policy profiles_select on public.profiles
  for select to authenticated
  using (id = auth.uid() or public.is_manager());

-- profiles: الإدخال لنفس المستخدم فقط، وبدور فاضي وحالة pending
drop policy if exists profiles_insert on public.profiles;
create policy profiles_insert on public.profiles
  for insert to authenticated
  with check (id = auth.uid() and role is null and status = 'pending');

-- profiles: التعديل لنفس المستخدم أو المدير (الأعمدة الحسّاسة محمية بالـ trigger)
drop policy if exists profiles_update on public.profiles;
create policy profiles_update on public.profiles
  for update to authenticated
  using (id = auth.uid() or public.is_manager())
  with check (id = auth.uid() or public.is_manager());

-- profiles: الحذف للمدير فقط
drop policy if exists profiles_delete on public.profiles;
create policy profiles_delete on public.profiles
  for delete to authenticated
  using (public.is_manager());

-- role_requests: صاحب الطلب يشوف طلبه، والمدير يشوف الكل
drop policy if exists role_requests_select on public.role_requests;
create policy role_requests_select on public.role_requests
  for select to authenticated
  using (user_id = auth.uid() or public.is_manager());

drop policy if exists role_requests_insert on public.role_requests;
create policy role_requests_insert on public.role_requests
  for insert to authenticated
  with check (user_id = auth.uid());

drop policy if exists role_requests_update on public.role_requests;
create policy role_requests_update on public.role_requests
  for update to authenticated
  using (public.is_manager())
  with check (public.is_manager());

drop policy if exists role_requests_delete on public.role_requests;
create policy role_requests_delete on public.role_requests
  for delete to authenticated
  using (public.is_manager());

-- support_tickets: المستخدم يكتب ويقرأ رسائله، والمدير يقرأ الكل
drop policy if exists support_tickets_select on public.support_tickets;
create policy support_tickets_select on public.support_tickets
  for select to authenticated
  using (user_id = auth.uid() or public.is_manager());

drop policy if exists support_tickets_insert on public.support_tickets;
create policy support_tickets_insert on public.support_tickets
  for insert to authenticated
  with check (user_id = auth.uid());

drop policy if exists support_tickets_update on public.support_tickets;
create policy support_tickets_update on public.support_tickets
  for update to authenticated
  using (public.is_manager())
  with check (public.is_manager());

-- ---------------------------------------------------------------------------
-- 7) الصلاحيات على مستوى الجداول والدوال
-- ---------------------------------------------------------------------------
grant usage on schema public to anon, authenticated;
grant select, insert, update, delete on public.profiles        to authenticated;
grant select, insert, update, delete on public.role_requests   to authenticated;
grant select, insert, update, delete on public.support_tickets to authenticated;

grant execute on function public.email_for_username(text) to anon, authenticated;
grant execute on function public.username_available(text) to anon, authenticated;
grant execute on function public.is_manager() to authenticated;

-- ---------------------------------------------------------------------------
-- 8) التحديث اللحظي للوحة المدير
--    بيخلّي لوحة المدير تتحدّث لوحدها لما حد يسجّل أو يتغيّر دوره.
-- ---------------------------------------------------------------------------
do $$
begin
  begin
    alter publication supabase_realtime add table public.profiles;
  exception when duplicate_object then null;
  end;
  begin
    alter publication supabase_realtime add table public.role_requests;
  exception when duplicate_object then null;
  end;
end $$;

-- ---------------------------------------------------------------------------
-- 9) تعيين أول مدير (شغّل البلوك ده بعد ما تسجّل من الموقع)
--    غيّر الإيميل لإيميلك، وبعد التنفيذ سجّل خروج ودخول تاني.
-- ---------------------------------------------------------------------------
-- update public.profiles
--    set role = 'manager', status = 'active', requested_role = null
--  where email = 'you@example.com';
--
-- delete from public.role_requests
--  where user_id = (select id from public.profiles where email = 'you@example.com');

-- ---------------------------------------------------------------------------
-- 10) الاشتراكات والخطط والعروض (المرحلة 1 — تفعيل يدوي بدون بوابة دفع)
--
--     التصميم معمول بحيث بوابة الدفع تتضاف بعدين من غير ما نغيّر شكل الجداول:
--     جدول subscriptions فيه source (manual/gateway/free_platform) و payment_ref
--     و paid_amount و currency، فأي بوابة هتكتب صف بنفس الشكل.
-- ---------------------------------------------------------------------------

-- الخطط اللي بيديرها المدير
create table if not exists public.plans (
  id          uuid primary key default gen_random_uuid(),
  name        text not null,
  description text,
  price       numeric(10, 2) not null default 0,
  currency    text not null default 'EGP',
  period      text not null default 'monthly' check (period in ('monthly', 'yearly')),
  is_active   boolean not null default true,
  sort_order  integer not null default 0,
  created_at  timestamptz not null default now()
);

-- العروض والخصومات على خطة معيّنة
create table if not exists public.offers (
  id             uuid primary key default gen_random_uuid(),
  plan_id        uuid references public.plans (id) on delete cascade,
  title          text not null,
  discount_type  text not null default 'percent' check (discount_type in ('percent', 'amount')),
  discount_value numeric(10, 2) not null default 0,
  starts_on      date not null,
  ends_on        date not null,
  is_active      boolean not null default true,
  created_at     timestamptz not null default now(),
  constraint offers_dates_ok check (ends_on >= starts_on)
);

-- الاشتراكات (تفعيل يدوي من المدير دلوقتي)
create table if not exists public.subscriptions (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null references public.profiles (id) on delete cascade,
  plan_id         uuid references public.plans (id) on delete set null,
  plan_name       text,
  period          text not null default 'monthly' check (period in ('monthly', 'yearly')),
  starts_on       date not null default current_date,
  ends_on         date not null,
  list_price      numeric(10, 2) not null default 0,
  discount_amount numeric(10, 2) not null default 0,
  paid_amount     numeric(10, 2) not null default 0,
  currency        text not null default 'EGP',
  offer_id        uuid references public.offers (id) on delete set null,
  offer_title     text,
  source          text not null default 'manual' check (source in ('manual', 'gateway', 'free_platform')),
  payment_ref     text,                       -- مرجع الدفع، فاضي للتفعيل اليدوي
  status          text not null default 'active' check (status in ('active', 'expired', 'cancelled')),
  note            text,
  created_by      uuid references public.profiles (id) on delete set null,
  created_at      timestamptz not null default now()
);

-- إعدادات عامة للمنصة: صف واحد بس (id = true)
create table if not exists public.platform_settings (
  id             boolean primary key default true check (id),
  free_mode      boolean not null default false,
  free_mode_note text,
  updated_at     timestamptz not null default now(),
  updated_by     uuid references public.profiles (id) on delete set null
);

insert into public.platform_settings (id) values (true) on conflict (id) do nothing;

create index if not exists subscriptions_user_idx on public.subscriptions (user_id);
create index if not exists subscriptions_status_idx on public.subscriptions (status, ends_on);
create index if not exists offers_plan_idx on public.offers (plan_id);

-- هل المنصة مجانية حاليًا؟
create or replace function public.is_free_mode()
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select coalesce((select free_mode from public.platform_settings where id = true), false);
$$;

alter table public.plans             enable row level security;
alter table public.offers            enable row level security;
alter table public.subscriptions     enable row level security;
alter table public.platform_settings enable row level security;

-- الخطط: الكل يقرأ النشط، والمدير يقرأ ويكتب الكل
drop policy if exists plans_select on public.plans;
create policy plans_select on public.plans
  for select to authenticated
  using (is_active or public.is_manager());

drop policy if exists plans_write on public.plans;
create policy plans_write on public.plans
  for all to authenticated
  using (public.is_manager())
  with check (public.is_manager());

-- العروض: نفس الفكرة
drop policy if exists offers_select on public.offers;
create policy offers_select on public.offers
  for select to authenticated
  using (is_active or public.is_manager());

drop policy if exists offers_write on public.offers;
create policy offers_write on public.offers
  for all to authenticated
  using (public.is_manager())
  with check (public.is_manager());

-- الاشتراكات: صاحب الاشتراك يشوف اشتراكاته، والمدير يشوف ويدير الكل
drop policy if exists subscriptions_select on public.subscriptions;
create policy subscriptions_select on public.subscriptions
  for select to authenticated
  using (user_id = auth.uid() or public.is_manager());

drop policy if exists subscriptions_write on public.subscriptions;
create policy subscriptions_write on public.subscriptions
  for all to authenticated
  using (public.is_manager())
  with check (public.is_manager());

-- إعدادات المنصة: الكل يقرأ (عشان يعرف لو المنصة مجانية)، والمدير بس يعدّل
drop policy if exists platform_settings_select on public.platform_settings;
create policy platform_settings_select on public.platform_settings
  for select to authenticated
  using (true);

drop policy if exists platform_settings_update on public.platform_settings;
create policy platform_settings_update on public.platform_settings
  for update to authenticated
  using (public.is_manager())
  with check (public.is_manager());

grant select, insert, update, delete on public.plans             to authenticated;
grant select, insert, update, delete on public.offers            to authenticated;
grant select, insert, update, delete on public.subscriptions     to authenticated;
grant select, update               on public.platform_settings  to authenticated;
grant execute on function public.is_free_mode() to authenticated;
-- ملف واحد بيشغّل كل المراحل مع بعض: المرحلة 2 (أدوات المعلم)، المرحلة 3 (الطالب وولي الأمر والأرباح والجلسات)،
-- المرحلة 4 (ملف المعلم العام، اشتراكات الطلاب، الدفع اليدوي، والشات المقيّد)،
-- المرحلة 5 (عمولة المنصة: نسبة + مستحقات + صرف + الرصيد وسجل الحركات + ملف الطالب + الاشتراك المجاني + الحصص)،
-- المرحلة 6 (طلبات سحب رصيد المعلم + متجر الكورسات + إلغاء الاشتراك)،
-- والمرحلة 7 (فيديو دروس الكورس + معاينة + تقدم الطالب)،
-- والمرحلة 8 (البث المباشر للحصة عبر Jitsi Meet مع كود دخول)،
-- والمرحلة 9 (السبورة التفاعلية + ملخص اشتراكات الطالب)،
-- والمرحلة 10 (دردشة لحظية + إشعارات + أصدقاء)،
-- والمرحلة 11 (الحضور والغياب + تصحيح الواجبات)،
-- والمرحلة 12 (الاستوديو: قوالب سلايدات جاهزة)،
-- والمرحلة 13 (الألعاب التفاعلية + منشئ لعبة + نتايج)،
-- والمرحلة 14 (تصحيح الألعاب في قاعدة البيانات + المعامل التفاعلية).
-- الترتيب مهم: شغّله من أوله لآخره مرة واحدة في SQL Editor. آمن لو اتشغّل أكتر من مرة.
-- الترتيب مهم: شغّله من أوله لآخره مرة واحدة في SQL Editor. آمن لو اتشغّل أكتر من مرة.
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

-- ---------------------------------------------------------------------------
-- 10) المرحلة 4: ملف المعلم العام، الاشتراكات، الدفع اليدوي (فودافون كاش)،
--     والشات المقيّد بالاشتراك.
--
--  الجداول الجديدة:
--    teacher_profiles       نبذة المعلم + المواد + أسعار الاشتراك
--    subscription_requests  طلب الطالب للاشتراك (المعلم يوافق/يرفض)
--    payments               الدفعات اليدوية + صورة التحويل + التأكيد
--    teacher_subscriptions  الاشتراك الفعلي (بداية/نهاية/تجديد)
--  أعمدة جديدة: lessons.is_preview, materials.is_preview (معاينة عامة)
--
--  كل الكتابة بتحصل من خلال دوال (security definer) مش insert مباشر،
--  عشان الحسابات (تفعيل الاشتراك بعد تأكيد الدفع) تتحسب في القاعدة مرة واحدة.
-- ---------------------------------------------------------------------------

-- الدوال بتتكلم عن جداول بتتعمل في نفس القسم، فبنوقف التحقق من الجسم وقت الإنشاء.
set check_function_bodies = off;

-- 1) ملف المعلم وأسعاره -----------------------------------------------------
create table if not exists public.teacher_profiles (
  teacher_id       uuid primary key references public.profiles (id) on delete cascade,
  headline         text,
  about            text,
  subjects         text,
  experience_years integer,
  content_price    numeric(10, 2) not null default 0,
  content_days     integer not null default 30,
  session_price    numeric(10, 2) not null default 0,
  payment_note     text,
  is_public        boolean not null default true,
  updated_at       timestamptz not null default now()
);

-- 2) طلبات الاشتراك ---------------------------------------------------------
create table if not exists public.subscription_requests (
  id         uuid primary key default gen_random_uuid(),
  teacher_id uuid not null references public.profiles (id) on delete cascade,
  student_id uuid not null references public.profiles (id) on delete cascade,
  kind       text not null default 'content',
  price      numeric(10, 2) not null default 0,
  days       integer not null default 30,
  status     text not null default 'pending',
  note       text,
  created_at timestamptz not null default now(),
  decided_at timestamptz,
  decided_by uuid references public.profiles (id) on delete set null,
  unique (teacher_id, student_id, kind)
);

-- 3) الدفعات اليدوية --------------------------------------------------------
create table if not exists public.payments (
  id            uuid primary key default gen_random_uuid(),
  request_id    uuid references public.subscription_requests (id) on delete set null,
  teacher_id    uuid not null references public.profiles (id) on delete cascade,
  student_id    uuid not null references public.profiles (id) on delete cascade,
  kind          text not null default 'content',
  amount        numeric(10, 2) not null default 0,
  method        text not null default 'vodafone_cash',
  reference     text,
  proof_path    text,
  note          text,
  status        text not null default 'submitted',
  period_days   integer not null default 30,
  submitted_at  timestamptz not null default now(),
  decided_at    timestamptz,
  decided_by    uuid references public.profiles (id) on delete set null,
  decision_note text
);

-- 4) الاشتراك الفعلي --------------------------------------------------------
create table if not exists public.teacher_subscriptions (
  id              uuid primary key default gen_random_uuid(),
  teacher_id      uuid not null references public.profiles (id) on delete cascade,
  student_id      uuid not null references public.profiles (id) on delete cascade,
  kind            text not null default 'content',
  status          text not null default 'active',
  price           numeric(10, 2) not null default 0,
  starts_on       date not null default current_date,
  ends_on         date,
  last_payment_id uuid references public.payments (id) on delete set null,
  renewals        integer not null default 0,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  unique (teacher_id, student_id, kind)
);

-- 5) المعاينة العامة للدروس والملفات ---------------------------------------
alter table public.lessons add column if not exists is_preview boolean not null default false;
alter table public.materials add column if not exists is_preview boolean not null default false;

-- قيود القيم
do $$ begin
  alter table public.subscription_requests add constraint subscription_requests_kind_chk
    check (kind in ('content', 'session'));
exception when duplicate_object then null; end $$;

do $$ begin
  alter table public.subscription_requests add constraint subscription_requests_status_chk
    check (status in ('pending', 'approved', 'rejected', 'active', 'cancelled'));
exception when duplicate_object then null; end $$;

do $$ begin
  alter table public.payments add constraint payments_status_chk
    check (status in ('submitted', 'confirmed', 'rejected'));
exception when duplicate_object then null; end $$;

do $$ begin
  alter table public.payments add constraint payments_kind_chk
    check (kind in ('content', 'session'));
exception when duplicate_object then null; end $$;

do $$ begin
  alter table public.teacher_subscriptions add constraint teacher_subscriptions_status_chk
    check (status in ('active', 'expired', 'cancelled'));
exception when duplicate_object then null; end $$;

do $$ begin
  alter table public.teacher_subscriptions add constraint teacher_subscriptions_kind_chk
    check (kind in ('content', 'session'));
exception when duplicate_object then null; end $$;

do $$ begin
  alter table public.teacher_profiles add constraint teacher_profiles_prices_chk
    check (content_price >= 0 and session_price >= 0 and content_days between 1 and 365);
exception when duplicate_object then null; end $$;

create index if not exists subscription_requests_teacher_idx on public.subscription_requests (teacher_id, status, created_at desc);
create index if not exists subscription_requests_student_idx on public.subscription_requests (student_id, created_at desc);
create index if not exists payments_teacher_idx on public.payments (teacher_id, status, submitted_at desc);
create index if not exists payments_student_idx on public.payments (student_id, submitted_at desc);
create index if not exists teacher_subs_teacher_idx on public.teacher_subscriptions (teacher_id, status);
create index if not exists teacher_subs_student_idx on public.teacher_subscriptions (student_id, status);

-- 6) الصلاحيات (RLS) -------------------------------------------------------
alter table public.teacher_profiles      enable row level security;
alter table public.subscription_requests enable row level security;
alter table public.payments              enable row level security;
alter table public.teacher_subscriptions enable row level security;

drop policy if exists teacher_profiles_select on public.teacher_profiles;
create policy teacher_profiles_select on public.teacher_profiles for select to authenticated
  using (true);

drop policy if exists teacher_profiles_write on public.teacher_profiles;
create policy teacher_profiles_write on public.teacher_profiles for all to authenticated
  using (teacher_id = auth.uid() or public.is_manager())
  with check (teacher_id = auth.uid() or public.is_manager());

drop policy if exists subscription_requests_select on public.subscription_requests;
create policy subscription_requests_select on public.subscription_requests for select to authenticated
  using (student_id = auth.uid() or teacher_id = auth.uid() or public.is_manager());

drop policy if exists payments_select on public.payments;
create policy payments_select on public.payments for select to authenticated
  using (student_id = auth.uid() or teacher_id = auth.uid() or public.is_manager());

drop policy if exists teacher_subscriptions_select on public.teacher_subscriptions;
create policy teacher_subscriptions_select on public.teacher_subscriptions for select to authenticated
  using (student_id = auth.uid() or teacher_id = auth.uid() or public.is_manager());

grant select on public.teacher_profiles, public.subscription_requests,
  public.payments, public.teacher_subscriptions to authenticated;
grant insert, update, delete on public.teacher_profiles to authenticated;

-- 7) دوال مساعدة -----------------------------------------------------------

-- هل الطالب الحالي عنده اشتراك ساري مع المعلم ده؟
create or replace function public.student_can_chat(p_teacher uuid)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1 from public.teacher_subscriptions s
    where s.teacher_id = p_teacher
      and s.student_id = auth.uid()
      and s.status = 'active'
      and (s.ends_on is null or s.ends_on >= current_date)
  );
$$;

grant execute on function public.student_can_chat(uuid) to authenticated;

-- هل المستخدم ده معلم؟ (دالة منفصلة عشان سياسات RLS ما تحتاجش تقرا جدول profiles)
create or replace function public.is_teacher_user(p_user uuid)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (select 1 from public.profiles p where p.id = p_user and p.role = 'teacher');
$$;

grant execute on function public.is_teacher_user(uuid) to authenticated;

-- هل الطالب ده عنده اشتراك ساري مع المعلم الحالي؟
create or replace function public.teacher_has_subscriber(p_student uuid)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1 from public.teacher_subscriptions s
    where s.teacher_id = auth.uid()
      and s.student_id = p_student
      and s.status = 'active'
      and (s.ends_on is null or s.ends_on >= current_date)
  );
$$;

grant execute on function public.teacher_has_subscriber(uuid) to authenticated;

-- تحويل الاشتراكات اللي عدّت مدتها لحالة "منتهي" (بتتنادى قبل أي قايمة)
create or replace function public.expire_subscriptions()
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_count integer := 0;
begin
  update public.teacher_subscriptions
     set status = 'expired', updated_at = now()
   where status = 'active'
     and ends_on is not null
     and ends_on < current_date;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

grant execute on function public.expire_subscriptions() to authenticated;

-- 8) حفظ إعدادات المعلم وأسعاره --------------------------------------------
create or replace function public.save_teacher_profile(
  p_headline text default null,
  p_about text default null,
  p_subjects text default null,
  p_experience integer default null,
  p_content_price numeric default 0,
  p_content_days integer default 30,
  p_session_price numeric default 0,
  p_payment_note text default null,
  p_is_public boolean default true
)
returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid  uuid := auth.uid();
  v_role public.user_role;
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;

  select role into v_role from public.profiles where id = v_uid;
  if v_role is distinct from 'teacher' and not public.is_manager() then
    raise exception 'not_a_teacher';
  end if;

  if coalesce(p_content_price, 0) < 0 or coalesce(p_session_price, 0) < 0 then
    raise exception 'invalid_price';
  end if;

  insert into public.teacher_profiles (
    teacher_id, headline, about, subjects, experience_years,
    content_price, content_days, session_price, payment_note, is_public, updated_at
  )
  values (
    v_uid, nullif(btrim(coalesce(p_headline, '')), ''), nullif(btrim(coalesce(p_about, '')), ''),
    nullif(btrim(coalesce(p_subjects, '')), ''), p_experience,
    coalesce(p_content_price, 0), coalesce(nullif(p_content_days, 0), 30),
    coalesce(p_session_price, 0), nullif(btrim(coalesce(p_payment_note, '')), ''),
    coalesce(p_is_public, true), now()
  )
  on conflict (teacher_id) do update
     set headline         = excluded.headline,
         about            = excluded.about,
         subjects         = excluded.subjects,
         experience_years = excluded.experience_years,
         content_price    = excluded.content_price,
         content_days     = excluded.content_days,
         session_price    = excluded.session_price,
         payment_note     = excluded.payment_note,
         is_public        = excluded.is_public,
         updated_at       = now();

  return 'saved';
end;
$$;

grant execute on function public.save_teacher_profile(text, text, text, integer, numeric, integer, numeric, text, boolean) to authenticated;

-- 9) قراءة ملف المعلم العام (نبذة + أسعار + فصول + معاينات) ----------------
create or replace function public.teacher_public_profile(p_teacher uuid)
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'id', p.id,
    'name', coalesce(nullif(p.full_name, ''), p.username, 'معلم'),
    'username', p.username,
    'photo', p.photo_url,
    'specialization', coalesce(p.specialization, ''),
    'headline', coalesce(tp.headline, ''),
    'about', coalesce(nullif(tp.about, ''), nullif(p.bio, ''), ''),
    'subjects', coalesce(tp.subjects, ''),
    'experience', coalesce(tp.experience_years, 0),
    'contentPrice', coalesce(tp.content_price, 0),
    'contentDays', coalesce(tp.content_days, 30),
    'sessionPrice', coalesce(tp.session_price, 0),
    'paymentNote', coalesce(tp.payment_note, ''),
    'isPublic', coalesce(tp.is_public, true),
    'studentsCount', (
      select count(distinct m.student_id) from public.class_members m
      join public.classes c on c.id = m.class_id
      where c.teacher_id = p.id
    ),
    'classes', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', c.id,
               'name', c.name,
               'gradeLevel', coalesce(c.grade_level, ''),
               'description', coalesce(c.description, ''),
               'studentsCount', (select count(*) from public.class_members m where m.class_id = c.id),
               'joined', exists (select 1 from public.class_members m where m.class_id = c.id and m.student_id = auth.uid()),
               'requestStatus', (select jr.status from public.join_requests jr where jr.class_id = c.id and jr.student_id = auth.uid())
             ) order by c.name)
      from public.classes c
      where c.teacher_id = p.id and c.is_active
    ), '[]'::jsonb),
    'previews', coalesce((
      select jsonb_agg(jsonb_build_object(
               'title', l.title,
               'content', coalesce(l.content, ''),
               'className', c.name
             ) order by l.created_at desc)
      from public.lessons l
      join public.classes c on c.id = l.class_id
      where c.teacher_id = p.id and l.is_preview and l.is_published
    ), '[]'::jsonb),
    'files', coalesce((
      select jsonb_agg(jsonb_build_object(
               'title', m.title,
               'fileName', coalesce(m.file_name, ''),
               'type', coalesce(m.mime_type, ''),
               'size', coalesce(m.size_bytes, 0),
               'className', c.name
             ) order by m.created_at desc)
      from public.materials m
      join public.classes c on c.id = m.class_id
      where c.teacher_id = p.id and m.is_preview
    ), '[]'::jsonb),
    'myRequest', (
      select jsonb_build_object('id', r.id, 'kind', r.kind, 'status', r.status, 'price', r.price, 'days', r.days,
                                'createdAt', r.created_at)
      from public.subscription_requests r
      where r.teacher_id = p.id and r.student_id = auth.uid()
      order by r.created_at desc limit 1
    ),
    'mySubscription', (
      select jsonb_build_object('kind', s.kind, 'status', s.status, 'startsOn', s.starts_on,
                                'endsOn', s.ends_on, 'price', s.price)
      from public.teacher_subscriptions s
      where s.teacher_id = p.id and s.student_id = auth.uid()
      order by s.updated_at desc limit 1
    ),
    'canChat', public.student_can_chat(p.id)
  )
  from public.profiles p
  left join public.teacher_profiles tp on tp.teacher_id = p.id
  where p.id = p_teacher and p.role = 'teacher';
$$;

grant execute on function public.teacher_public_profile(uuid) to authenticated;

-- 10) قايمة المعلمين للطالب (بالأسعار وحالة الاشتراك) ----------------------
--      دالة جديدة لوحدها (مش تعديل على list_teachers_for_student القديمة)
--      عشان الملف يفضل آمن لو اتشغّل أكتر من مرة ومن غير ما نغيّر نوع رجوع دالة موجودة.
create or replace function public.student_teacher_directory()
returns table (
  teacher_uid    uuid,
  teacher_name   text,
  teacher_spec   text,
  headline       text,
  content_price  numeric,
  content_days   integer,
  session_price  numeric,
  active_classes integer,
  total_students integer,
  sub_status     text,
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
    coalesce(tp.headline, ''),
    coalesce(tp.content_price, 0),
    coalesce(tp.content_days, 30),
    coalesce(tp.session_price, 0),
    (select count(*)::int from public.classes c where c.teacher_id = p.id and c.is_active),
    (select count(distinct m.student_id)::int
       from public.class_members m
       join public.classes c on c.id = m.class_id
      where c.teacher_id = p.id),
    (select s.status from public.teacher_subscriptions s
      where s.teacher_id = p.id and s.student_id = auth.uid()
      order by s.updated_at desc limit 1),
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
  left join public.teacher_profiles tp on tp.teacher_id = p.id
  where p.role = 'teacher' and p.status = 'active' and coalesce(tp.is_public, true)
  order by 2;
$$;

grant execute on function public.student_teacher_directory() to authenticated;

-- 11) الطالب يطلب اشتراك ---------------------------------------------------
create or replace function public.request_subscription(p_teacher uuid, p_kind text default 'content', p_note text default null)
returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid   uuid := auth.uid();
  v_role  public.user_role;
  v_name  text;
  v_tp    public.teacher_profiles;
  v_price numeric := 0;
  v_days  integer := 30;
  v_kind  text := coalesce(nullif(p_kind, ''), 'content');
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;

  select role, coalesce(nullif(full_name, ''), username) into v_role, v_name
    from public.profiles where id = v_uid;

  if v_role is distinct from 'student' then
    raise exception 'not_a_student';
  end if;

  if v_kind not in ('content', 'session') then
    raise exception 'invalid_kind';
  end if;

  if not exists (
    select 1 from public.profiles p where p.id = p_teacher and p.role = 'teacher' and p.status = 'active'
  ) then
    raise exception 'teacher_not_found';
  end if;

  select * into v_tp from public.teacher_profiles where teacher_id = p_teacher;
  if v_kind = 'content' then
    v_price := coalesce(v_tp.content_price, 0);
    v_days  := coalesce(v_tp.content_days, 30);
  else
    v_price := coalesce(v_tp.session_price, 0);
    v_days  := 1;
  end if;

  if exists (
    select 1 from public.teacher_subscriptions s
    where s.teacher_id = p_teacher and s.student_id = v_uid
      and s.status = 'active' and (s.ends_on is null or s.ends_on >= current_date)
  ) then
    raise exception 'already_subscribed';
  end if;

  insert into public.subscription_requests (teacher_id, student_id, kind, price, days, status, note)
  values (p_teacher, v_uid, v_kind, v_price, v_days, 'pending', nullif(btrim(coalesce(p_note, '')), ''))
  on conflict (teacher_id, student_id, kind) do update
     set price      = excluded.price,
         days       = excluded.days,
         status     = 'pending',
         note       = excluded.note,
         created_at = now(),
         decided_at = null,
         decided_by = null;

  insert into public.notifications (recipient_id, sender_id, title, body, kind)
  values (p_teacher, v_uid, 'طلب اشتراك جديد',
          coalesce(v_name, 'طالب') || ' طلب اشتراك ' ||
          case when v_kind = 'content' then 'المحتوى' else 'الحصة' end, 'subscription');

  return 'pending';
end;
$$;

grant execute on function public.request_subscription(uuid, text, text) to authenticated;

-- 12) المعلم يوافق أو يرفض طلب الاشتراك ------------------------------------
create or replace function public.decide_subscription_request(p_request uuid, p_approve boolean default true, p_note text default null)
returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_req   public.subscription_requests;
  v_label text;
begin
  if auth.uid() is null then
    raise exception 'not_authenticated';
  end if;

  select * into v_req from public.subscription_requests where id = p_request;
  if v_req.id is null then
    raise exception 'request_not_found';
  end if;

  if not (v_req.teacher_id = auth.uid() or public.is_manager()) then
    raise exception 'not_your_request';
  end if;

  v_label := case when v_req.kind = 'content' then 'المحتوى' else 'الحصة' end;

  if coalesce(p_approve, true) then
    if coalesce(v_req.price, 0) <= 0 then
      -- مجاني: الاشتراك بيفتح على طول بعد الموافقة
      insert into public.teacher_subscriptions (teacher_id, student_id, kind, status, price, starts_on, ends_on, renewals)
      values (v_req.teacher_id, v_req.student_id, v_req.kind, 'active', 0, current_date, null, 0)
      on conflict (teacher_id, student_id, kind) do update
         set status = 'active', price = 0, ends_on = null, updated_at = now();

      update public.subscription_requests
         set status = 'active', decided_at = now(), decided_by = auth.uid(), note = coalesce(p_note, note)
       where id = p_request;

      insert into public.notifications (recipient_id, sender_id, title, body, kind)
      values (v_req.student_id, auth.uid(), 'تم قبول اشتراكك',
              'اشتراك ' || v_label || ' اتفتح — الشات مع المعلم بقى متاح.', 'subscription');

      return 'active';
    end if;

    update public.subscription_requests
       set status = 'approved', decided_at = now(), decided_by = auth.uid(), note = coalesce(p_note, note)
     where id = p_request;

    insert into public.notifications (recipient_id, sender_id, title, body, kind)
    values (v_req.student_id, auth.uid(), 'تم قبول طلب الاشتراك',
            'حوّل ' || v_req.price || ' جنيه فودافون كاش وابعت صورة التحويل عشان يتفعّل اشتراك ' || v_label || '.', 'subscription');

    return 'approved';
  end if;

  update public.subscription_requests
     set status = 'rejected', decided_at = now(), decided_by = auth.uid(), note = coalesce(p_note, note)
   where id = p_request;

  insert into public.notifications (recipient_id, sender_id, title, body, kind)
  values (v_req.student_id, auth.uid(), 'طلب الاشتراك اترفض',
          'طلب اشتراك ' || v_label || ' اترفض.', 'subscription');

  return 'rejected';
end;
$$;

grant execute on function public.decide_subscription_request(uuid, boolean, text) to authenticated;

-- 13) الطالب يبعت الدفعة (صورة التحويل) ------------------------------------
create or replace function public.submit_payment(
  p_request uuid,
  p_amount numeric default null,
  p_reference text default null,
  p_proof_path text default null,
  p_note text default null
)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_req public.subscription_requests;
  v_id  uuid;
  v_name text;
begin
  if auth.uid() is null then
    raise exception 'not_authenticated';
  end if;

  select * into v_req from public.subscription_requests where id = p_request;
  if v_req.id is null then
    raise exception 'request_not_found';
  end if;
  if v_req.student_id <> auth.uid() then
    raise exception 'not_your_request';
  end if;
  if v_req.status <> 'approved' then
    raise exception 'request_not_approved';
  end if;
  if nullif(btrim(coalesce(p_proof_path, '')), '') is null then
    raise exception 'proof_required';
  end if;

  insert into public.payments (request_id, teacher_id, student_id, kind, amount, reference,
                               proof_path, note, status, period_days)
  values (v_req.id, v_req.teacher_id, v_req.student_id, v_req.kind,
          coalesce(nullif(p_amount, 0), v_req.price), nullif(btrim(coalesce(p_reference, '')), ''),
          p_proof_path, nullif(btrim(coalesce(p_note, '')), ''), 'submitted', v_req.days)
  returning id into v_id;

  select coalesce(nullif(full_name, ''), username) into v_name from public.profiles where id = auth.uid();

  insert into public.notifications (recipient_id, sender_id, title, body, kind)
  values (v_req.teacher_id, auth.uid(), 'دفعة جديدة في انتظار التأكيد',
          coalesce(v_name, 'طالب') || ' بعت إثبات تحويل بمبلغ ' || coalesce(nullif(p_amount, 0), v_req.price) || ' جنيه.', 'payment');

  return v_id;
end;
$$;

grant execute on function public.submit_payment(uuid, numeric, text, text, text) to authenticated;

-- 14) تأكيد الدفع وتفعيل/تجديد الاشتراك ------------------------------------
create or replace function public.confirm_payment(p_payment uuid, p_approve boolean default true, p_note text default null)
returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_pay   public.payments;
  v_days  integer;
  v_label text;
begin
  if auth.uid() is null then
    raise exception 'not_authenticated';
  end if;

  select * into v_pay from public.payments where id = p_payment;
  if v_pay.id is null then
    raise exception 'payment_not_found';
  end if;

  if not (v_pay.teacher_id = auth.uid() or public.is_manager()) then
    raise exception 'not_your_payment';
  end if;

  if v_pay.status = 'confirmed' then
    raise exception 'already_confirmed';
  end if;

  v_days := coalesce(nullif(v_pay.period_days, 0), 30);
  v_label := case when v_pay.kind = 'content' then 'المحتوى' else 'الحصة' end;

  if coalesce(p_approve, true) then
    update public.payments
       set status = 'confirmed', decided_at = now(), decided_by = auth.uid(),
           decision_note = nullif(btrim(coalesce(p_note, '')), '')
     where id = p_payment;

    insert into public.teacher_subscriptions
      (teacher_id, student_id, kind, status, price, starts_on, ends_on, last_payment_id, renewals)
    values
      (v_pay.teacher_id, v_pay.student_id, v_pay.kind, 'active', v_pay.amount,
       current_date, current_date + v_days, p_payment, 0)
    on conflict (teacher_id, student_id, kind) do update
       set status          = 'active',
           price           = excluded.price,
           starts_on       = least(public.teacher_subscriptions.starts_on, current_date),
           ends_on         = greatest(coalesce(public.teacher_subscriptions.ends_on, current_date), current_date) + v_days,
           last_payment_id = excluded.last_payment_id,
           renewals        = public.teacher_subscriptions.renewals + 1,
           updated_at      = now();

    update public.subscription_requests
       set status = 'active'
     where id = v_pay.request_id;

    insert into public.notifications (recipient_id, sender_id, title, body, kind)
    values (v_pay.student_id, auth.uid(), 'تم تأكيد الدفع',
            'اشتراك ' || v_label || ' اتفعّل — الشات مع المعلم بقى متاح.', 'payment');

    return 'confirmed';
  end if;

  update public.payments
     set status = 'rejected', decided_at = now(), decided_by = auth.uid(),
         decision_note = nullif(btrim(coalesce(p_note, '')), '')
   where id = p_payment;

  insert into public.notifications (recipient_id, sender_id, title, body, kind)
  values (v_pay.student_id, auth.uid(), 'الدفعة اترفضت',
          'الدفعة اترفضت.' || coalesce(' السبب: ' || nullif(btrim(p_note), ''), ''), 'payment');

  return 'rejected';
end;
$$;

grant execute on function public.confirm_payment(uuid, boolean, text) to authenticated;

-- 15) اشتراكات الطالب (مع حالة الشات) --------------------------------------
create or replace function public.my_teacher_subscriptions()
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
begin
  perform public.expire_subscriptions();

  return coalesce((
    select jsonb_agg(row_to_json(x) order by x."updatedAt" desc)
    from (
      select s.id,
             s.teacher_id as "teacherId",
             coalesce(nullif(p.full_name, ''), p.username, 'معلم') as "teacherName",
             coalesce(p.specialization, '') as "teacherSpec",
             s.kind,
             s.status,
             s.price,
             s.starts_on as "startsOn",
             s.ends_on as "endsOn",
             s.updated_at as "updatedAt",
             (s.status = 'active' and (s.ends_on is null or s.ends_on >= current_date)) as "canChat",
             (select r.id from public.subscription_requests r
               where r.teacher_id = s.teacher_id and r.student_id = v_uid and r.kind = s.kind
               order by r.created_at desc limit 1) as "requestId",
             (select count(*) from public.payments pay
               where pay.teacher_id = s.teacher_id and pay.student_id = v_uid and pay.status = 'submitted') as "pendingPayments"
      from public.teacher_subscriptions s
      join public.profiles p on p.id = s.teacher_id
      where s.student_id = v_uid
    ) x
  ), '[]'::jsonb);
end;
$$;

grant execute on function public.my_teacher_subscriptions() to authenticated;

-- 16) لوحة اشتراكات المعلم (طلبات + دفعات + مشتركين + إجمالي) ---------------
create or replace function public.teacher_subscription_board()
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid  uuid := auth.uid();
  v_mode text;
  v_pct  numeric;
  v_total numeric;
begin
  perform public.expire_subscriptions();

  select coalesce(commission_mode, 'none'), coalesce(commission_teacher_pct, 0)
    into v_mode, v_pct
    from public.platform_settings where id = true;

  select coalesce(sum(amount), 0) into v_total
    from public.payments where teacher_id = v_uid and status = 'confirmed';

  return jsonb_build_object(
    'requests', coalesce((
      select jsonb_agg(row_to_json(r) order by r."createdAt" desc)
      from (
        select sr.id, sr.kind, sr.status, sr.price, sr.days, sr.note,
               sr.created_at as "createdAt",
               sr.student_id as "studentId",
               coalesce(nullif(sp.full_name, ''), sp.username, 'طالب') as "studentName",
               coalesce(sp.username, '') as username,
               coalesce(sp.email, '') as email
        from public.subscription_requests sr
        join public.profiles sp on sp.id = sr.student_id
        where sr.teacher_id = v_uid
      ) r
    ), '[]'::jsonb),
    'payments', coalesce((
      select jsonb_agg(row_to_json(pay) order by pay."submittedAt" desc)
      from (
        select pm.id, pm.kind, pm.amount, pm.status, pm.reference, pm.proof_path as "proofPath",
               pm.note, pm.submitted_at as "submittedAt", pm.decided_at as "decidedAt",
               pm.decision_note as "decisionNote",
               pm.student_id as "studentId",
               coalesce(nullif(sp.full_name, ''), sp.username, 'طالب') as "studentName"
        from public.payments pm
        join public.profiles sp on sp.id = pm.student_id
        where pm.teacher_id = v_uid
      ) pay
    ), '[]'::jsonb),
    'subscribers', coalesce((
      select jsonb_agg(row_to_json(s) order by s."endsOn" desc nulls first)
      from (
        select ts.id, ts.kind, ts.status, ts.price, ts.starts_on as "startsOn", ts.ends_on as "endsOn",
               ts.renewals, ts.student_id as "studentId",
               coalesce(nullif(sp.full_name, ''), sp.username, 'طالب') as "studentName",
               (ts.status = 'active' and (ts.ends_on is null or ts.ends_on >= current_date)) as "canChat"
        from public.teacher_subscriptions ts
        join public.profiles sp on sp.id = ts.student_id
        where ts.teacher_id = v_uid
      ) s
    ), '[]'::jsonb),
    'revenue', jsonb_build_object(
      'confirmed', v_total,
      'commissionMode', v_mode,
      'teacherPct', v_pct,
      'teacherShare', case when v_mode = 'percent' then v_total * v_pct / 100 else v_total end,
      'platformShare', case when v_mode = 'percent' then v_total - (v_total * v_pct / 100) else 0 end
    )
  );
end;
$$;

grant execute on function public.teacher_subscription_board() to authenticated;

-- 17) كل المدفوعات (للمدير) -------------------------------------------------
create or replace function public.all_payments()
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if not public.is_manager() then
    raise exception 'not_allowed';
  end if;

  return coalesce((
    select jsonb_agg(row_to_json(x) order by x."submittedAt" desc)
    from (
      select pm.id, pm.kind, pm.amount, pm.status, pm.reference, pm.proof_path as "proofPath",
             pm.note, pm.submitted_at as "submittedAt", pm.decided_at as "decidedAt",
             pm.decision_note as "decisionNote",
             pm.student_id as "studentId",
             coalesce(nullif(st.full_name, ''), st.username, 'طالب') as "studentName",
             pm.teacher_id as "teacherId",
             coalesce(nullif(te.full_name, ''), te.username, 'معلم') as "teacherName"
      from public.payments pm
      join public.profiles st on st.id = pm.student_id
      join public.profiles te on te.id = pm.teacher_id
    ) x
  ), '[]'::jsonb);
end;
$$;

grant execute on function public.all_payments() to authenticated;

-- 18) الشات: سياسات إضافية للطالب والمعلم المشتركين -------------------------
drop policy if exists messages_insert_student_teacher on public.messages;
create policy messages_insert_student_teacher on public.messages for insert to authenticated
  with check (
    sender_id = auth.uid()
    and recipient_id is not null
    and class_id is null
    and public.is_teacher_user(recipient_id)
    and public.student_can_chat(recipient_id)
  );

drop policy if exists messages_insert_teacher_subscriber on public.messages;
create policy messages_insert_teacher_subscriber on public.messages for insert to authenticated
  with check (
    sender_id = auth.uid()
    and recipient_id is not null
    and class_id is null
    and public.teacher_has_subscriber(recipient_id)
  );

-- 19) التخزين: bucket اسمه payments لإثباتات التحويل ------------------------
--     المسار: <student_uid>/<teacher_uid>/<timestamp>-<file_name>
insert into storage.buckets (id, name, public)
values ('payments', 'payments', false)
on conflict (id) do nothing;

drop policy if exists payments_objects_insert on storage.objects;
create policy payments_objects_insert on storage.objects for insert to authenticated
  with check (
    bucket_id = 'payments'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists payments_objects_read on storage.objects;
create policy payments_objects_read on storage.objects for select to authenticated
  using (
    bucket_id = 'payments'
    and (
      (storage.foldername(name))[1] = auth.uid()::text
      or (storage.foldername(name))[2] = auth.uid()::text
      or public.is_manager()
    )
  );

-- إرجاع الإعداد الافتراضي بعد ما خلصنا
set check_function_bodies = on;

set check_function_bodies = on;

-- ---------------------------------------------------------------------------
-- 11) المرحلة 5: عمولة المنصة على اشتراكات الطلاب
--
--  الفلوس بتتحصّل على محفظة المنصة (فودافون كاش)، والمدير هو اللي بيأكد الدفع،
--  والقاعدة بتحسب نصيب المنصة ونصيب المعلم على كل دفعة وتخزّن النسبة وقت الدفع
--  (فتغيير النسبة بعد كده مبيأثرش على الدفعات القديمة).
--
--  الجديد:
--    platform_settings.platform_commission_pct   نسبة المنصة (0-100، افتراضي 20)
--    platform_settings.platform_wallet           محفظة المنصة
--    payments.platform_pct / platform_share / teacher_share / payout_id
--    teacher_payouts                             سجل تحويلات المنصة للمعلمين
--  + دوال: set_platform_commission_pct, confirm_payment (نسخة المدير),
--    manager_commission_board, record_teacher_payout, teacher_commission_summary,
--    wallet_summary (ملخص الرصيد لكل دور), wallet_ledger (سجل الحركات),
--    student_profile (ملف الطالب الشخصي بصلاحيات محددة),
--    decide_subscription_request (نسخة بمدة محددة للاشتراك المجاني),
--    request_subscription (منع التكرار لنفس النوع بس)
-- ---------------------------------------------------------------------------
set check_function_bodies = off;

-- 1) إعدادات النسبة والمحفظة -----------------------------------------------
alter table public.platform_settings add column if not exists platform_commission_pct numeric(5, 2) not null default 20;
alter table public.platform_settings add column if not exists platform_wallet text;

update public.platform_settings
   set platform_commission_pct = 20
 where id = true and (platform_commission_pct is null or platform_commission_pct < 0 or platform_commission_pct > 100);

update public.platform_settings
   set platform_wallet = '01063089918'
 where id = true and (platform_wallet is null or btrim(platform_wallet) = '');

do $$ begin
  alter table public.platform_settings add constraint platform_settings_commission_pct_chk
    check (platform_commission_pct >= 0 and platform_commission_pct <= 100);
exception when duplicate_object then null; end $$;

-- 2) لقطة النسبة على كل دفعة -----------------------------------------------
alter table public.payments add column if not exists platform_pct numeric(5, 2);
alter table public.payments add column if not exists platform_share numeric(10, 2);
alter table public.payments add column if not exists teacher_share numeric(10, 2);
alter table public.payments add column if not exists payout_id uuid;

-- 3) سجل تحويلات المنصة للمعلمين ------------------------------------------
create table if not exists public.teacher_payouts (
  id         uuid primary key default gen_random_uuid(),
  teacher_id uuid not null references public.profiles (id) on delete cascade,
  amount     numeric(10, 2) not null default 0,
  method     text not null default 'vodafone_cash',
  note       text,
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now()
);

do $$ begin
  alter table public.payments add constraint payments_payout_fk
    foreign key (payout_id) references public.teacher_payouts (id) on delete set null;
exception when duplicate_object then null; end $$;

create index if not exists teacher_payouts_teacher_idx on public.teacher_payouts (teacher_id, created_at desc);
create index if not exists payments_payout_idx on public.payments (payout_id);

alter table public.teacher_payouts enable row level security;

drop policy if exists teacher_payouts_select on public.teacher_payouts;
create policy teacher_payouts_select on public.teacher_payouts for select to authenticated
  using (teacher_id = auth.uid() or public.is_manager());

grant select on public.teacher_payouts to authenticated;

-- الدفعات المؤكدة اللي اتسجلت قبل كده: نكمّلها بالنسبة الحالية عشان الأرقام تطلع مضبوطة
update public.payments
   set platform_pct = coalesce(platform_pct,
        (select platform_commission_pct from public.platform_settings where id = true), 20)
 where status = 'confirmed' and platform_pct is null;

update public.payments
   set platform_share = round(amount * platform_pct / 100, 2)
 where platform_share is null and platform_pct is not null;

update public.payments
   set teacher_share = amount - coalesce(platform_share, 0)
 where teacher_share is null;

-- 4) نسبة المنصة (للمدير) --------------------------------------------------
create or replace function public.set_platform_commission_pct(p_pct numeric)
returns numeric
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_pct numeric := coalesce(p_pct, 20);
begin
  if not public.is_manager() then
    raise exception 'not_allowed';
  end if;
  if v_pct < 0 or v_pct > 100 then
    raise exception 'invalid_pct';
  end if;

  update public.platform_settings set platform_commission_pct = v_pct where id = true;
  return v_pct;
end;
$$;

grant execute on function public.set_platform_commission_pct(numeric) to authenticated;

-- 5) تأكيد الدفع (المدير بس) + حساب نصيب المنصة والمعلم ---------------------
create or replace function public.confirm_payment(p_payment uuid, p_approve boolean default true, p_note text default null)
returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_pay    public.payments;
  v_days   integer;
  v_pct    numeric;
  v_plat   numeric;
  v_teach  numeric;
  v_label  text;
  v_teacher uuid;
  v_class  text;
begin
  if auth.uid() is null then
    raise exception 'not_authenticated';
  end if;

  -- الفلوس بتتحصّل على محفظة المنصة، فالتأكيد للمدير بس
  if not public.is_manager() then
    raise exception 'manager_only';
  end if;

  select * into v_pay from public.payments where id = p_payment;
  if v_pay.id is null then
    raise exception 'payment_not_found';
  end if;
  if v_pay.status = 'confirmed' then
    raise exception 'already_confirmed';
  end if;

  v_days := coalesce(nullif(v_pay.period_days, 0), 30);
  v_label := case when v_pay.kind = 'content' then 'المحتوى' else 'الحصة' end;
  v_teacher := v_pay.teacher_id;
  select coalesce(name, '') into v_class from public.classes where teacher_id = v_teacher limit 1;

  if coalesce(p_approve, true) then
    -- النسبة وقت الدفع بس هي اللي بتتحسب
    select coalesce(platform_commission_pct, 20) into v_pct
      from public.platform_settings where id = true;
    v_pct := coalesce(v_pct, 20);
    v_plat := round(v_pay.amount * v_pct / 100, 2);
    v_teach := v_pay.amount - v_plat;

    update public.payments
       set status = 'confirmed',
           decided_at = now(),
           decided_by = auth.uid(),
           decision_note = nullif(btrim(coalesce(p_note, '')), ''),
           platform_pct = v_pct,
           platform_share = v_plat,
           teacher_share = v_teach
     where id = p_payment;

    insert into public.teacher_subscriptions
      (teacher_id, student_id, kind, status, price, starts_on, ends_on, last_payment_id, renewals)
    values
      (v_pay.teacher_id, v_pay.student_id, v_pay.kind, 'active', v_pay.amount,
       current_date, current_date + v_days, p_payment, 0)
    on conflict (teacher_id, student_id, kind) do update
       set status          = 'active',
           price           = excluded.price,
           starts_on       = least(public.teacher_subscriptions.starts_on, current_date),
           ends_on         = greatest(coalesce(public.teacher_subscriptions.ends_on, current_date), current_date) + v_days,
           last_payment_id = excluded.last_payment_id,
           renewals        = public.teacher_subscriptions.renewals + 1,
           updated_at      = now();

    update public.subscription_requests set status = 'active' where id = v_pay.request_id;

    insert into public.notifications (recipient_id, sender_id, title, body, kind)
    values (v_pay.student_id, auth.uid(), 'تم تأكيد الدفع',
            'اشتراك ' || v_label || ' اتفعّل — الشات مع المعلم بقى متاح.', 'payment');

    insert into public.notifications (recipient_id, sender_id, title, body, kind)
    values (v_pay.teacher_id, auth.uid(), 'دفعة طالب اتأكدت',
            'دفعة بمبلغ ' || v_pay.amount || ' جنيه اتأكدت. نصيبك ' || v_teach ||
            ' جنيه ونصيب المنصة ' || v_plat || ' جنيه.', 'payment');

    return 'confirmed';
  end if;

  update public.payments
     set status = 'rejected', decided_at = now(), decided_by = auth.uid(),
         decision_note = nullif(btrim(coalesce(p_note, '')), '')
   where id = p_payment;

  insert into public.notifications (recipient_id, sender_id, title, body, kind)
  values (v_pay.student_id, auth.uid(), 'الدفعة اترفضت',
          'الدفعة اترفضت.' || coalesce(' السبب: ' || nullif(btrim(p_note), ''), ''), 'payment');

  return 'rejected';
end;
$$;

grant execute on function public.confirm_payment(uuid, boolean, text) to authenticated;

-- 6) لوحة المدير: النسبة + المحصّل + مستحقات كل معلم + الصرف -----------------
create or replace function public.manager_commission_board()
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_pct    numeric;
  v_wallet text;
begin
  if not public.is_manager() then
    raise exception 'not_allowed';
  end if;

  select coalesce(platform_commission_pct, 20),
         coalesce(nullif(btrim(platform_wallet), ''), '01063089918')
    into v_pct, v_wallet
    from public.platform_settings where id = true;

  return jsonb_build_object(
    'pct', coalesce(v_pct, 20),
    'wallet', coalesce(v_wallet, '01063089918'),
    'totals', jsonb_build_object(
      'confirmed', coalesce((select sum(amount) from public.payments where status = 'confirmed'), 0),
      'platform', coalesce((select sum(coalesce(platform_share, 0)) from public.payments where status = 'confirmed'), 0),
      'teachers', coalesce((select sum(coalesce(teacher_share, 0)) from public.payments where status = 'confirmed'), 0),
      'paidOut', coalesce((select sum(amount) from public.teacher_payouts), 0),
      'due', coalesce((
        select sum(coalesce(teacher_share, 0)) from public.payments
        where status = 'confirmed' and payout_id is null), 0)
    ),
    'teachers', coalesce((
      select jsonb_agg(row_to_json(x) order by x."due" desc, x."teacherName")
      from (
        select p.id as "teacherId",
               coalesce(nullif(p.full_name, ''), p.username, 'معلم') as "teacherName",
               coalesce((select count(*) from public.teacher_subscriptions ts
                          where ts.teacher_id = p.id and ts.status = 'active'), 0) as "activeSubs",
               coalesce((select sum(pay.amount) from public.payments pay
                          where pay.teacher_id = p.id and pay.status = 'confirmed'), 0) as "total",
               coalesce((select sum(coalesce(pay.teacher_share, 0)) from public.payments pay
                          where pay.teacher_id = p.id and pay.status = 'confirmed'), 0) as "share",
               coalesce((select sum(pay.platform_share) from public.payments pay
                          where pay.teacher_id = p.id and pay.status = 'confirmed'), 0) as "platform",
               coalesce((select sum(po.amount) from public.teacher_payouts po
                          where po.teacher_id = p.id), 0) as "paidOut",
               coalesce((select sum(coalesce(pay.teacher_share, 0)) from public.payments pay
                          where pay.teacher_id = p.id and pay.status = 'confirmed'
                            and pay.payout_id is null), 0) as "due"
        from public.profiles p
        where p.role = 'teacher'
      ) x
    ), '[]'::jsonb),
    'pending', coalesce((
      select jsonb_agg(row_to_json(y) order by y."submittedAt" desc)
      from (
        select pm.id, pm.kind, pm.amount, pm.reference, pm.proof_path as "proofPath", pm.note,
               pm.submitted_at as "submittedAt",
               pm.student_id as "studentId",
               coalesce(nullif(st.full_name, ''), st.username, 'طالب') as "studentName",
               pm.teacher_id as "teacherId",
               coalesce(nullif(te.full_name, ''), te.username, 'معلم') as "teacherName"
        from public.payments pm
        join public.profiles st on st.id = pm.student_id
        join public.profiles te on te.id = pm.teacher_id
        where pm.status = 'submitted'
      ) y
    ), '[]'::jsonb),
    'payouts', coalesce((
      select jsonb_agg(row_to_json(z) order by z."createdAt" desc)
      from (
        select po.id, po.amount, po.note, po.created_at as "createdAt",
               po.teacher_id as "teacherId",
               coalesce(nullif(t.full_name, ''), t.username, 'معلم') as "teacherName"
        from public.teacher_payouts po
        join public.profiles t on t.id = po.teacher_id
        limit 20
      ) z
    ), '[]'::jsonb)
  );
end;
$$;

grant execute on function public.manager_commission_board() to authenticated;

-- 7) تسجيل تحويل للمعلم (بيصفّر المستحق) -----------------------------------
create or replace function public.record_teacher_payout(p_teacher uuid, p_note text default null)
returns numeric
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_due    numeric := 0;
  v_payout uuid;
begin
  if not public.is_manager() then
    raise exception 'not_allowed';
  end if;

  select coalesce(sum(coalesce(teacher_share, 0)), 0) into v_due
    from public.payments
   where teacher_id = p_teacher and status = 'confirmed' and payout_id is null;

  if v_due <= 0 then
    raise exception 'nothing_due';
  end if;

  insert into public.teacher_payouts (teacher_id, amount, note, created_by)
  values (p_teacher, v_due, nullif(btrim(coalesce(p_note, '')), ''), auth.uid())
  returning id into v_payout;

  update public.payments
     set payout_id = v_payout
   where teacher_id = p_teacher and status = 'confirmed' and payout_id is null;

  insert into public.notifications (recipient_id, sender_id, title, body, kind)
  values (p_teacher, auth.uid(), 'اتحوّل لك مستحقاتك',
          'المنصة حوّلت لك ' || v_due || ' جنيه.', 'payout');

  return v_due;
end;
$$;

grant execute on function public.record_teacher_payout(uuid, text) to authenticated;

-- 8) ملخص المعلم: إجمالي اشتراكات طلابه ونصيبه والمستحق ---------------------
create or replace function public.teacher_commission_summary()
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;

  return jsonb_build_object(
    'pct', coalesce((select platform_commission_pct from public.platform_settings where id = true), 20),
    'total', coalesce((select sum(amount) from public.payments
                        where teacher_id = v_uid and status = 'confirmed'), 0),
    'platform', coalesce((select sum(coalesce(platform_share, 0)) from public.payments
                           where teacher_id = v_uid and status = 'confirmed'), 0),
    'share', coalesce((select sum(coalesce(teacher_share, 0)) from public.payments
                        where teacher_id = v_uid and status = 'confirmed'), 0),
    'paidOut', coalesce((select sum(amount) from public.teacher_payouts
                          where teacher_id = v_uid), 0),
    'due', coalesce((select sum(coalesce(teacher_share, 0)) from public.payments
                      where teacher_id = v_uid and status = 'confirmed' and payout_id is null), 0),
    'students', coalesce((select count(distinct student_id) from public.teacher_subscriptions
                           where teacher_id = v_uid), 0),
    'activeSubs', coalesce((select count(*) from public.teacher_subscriptions
                             where teacher_id = v_uid and status = 'active'), 0),
    'payments', coalesce((
      select jsonb_agg(row_to_json(x) order by x."submittedAt" desc)
      from (
        select pm.id, pm.kind, pm.amount, pm.status,
               pm.student_id as "studentId",
               pm.platform_pct as "platformPct",
               pm.platform_share as "platformShare",
               pm.teacher_share as "teacherShare",
               (pm.payout_id is not null) as "paidOut",
               pm.submitted_at as "submittedAt",
               coalesce(nullif(sp.full_name, ''), sp.username, 'طالب') as "studentName"
        from public.payments pm
        join public.profiles sp on sp.id = pm.student_id
        where pm.teacher_id = v_uid
        limit 30
      ) x
    ), '[]'::jsonb),
    'payouts', coalesce((
      select jsonb_agg(row_to_json(y) order by y."createdAt" desc)
      from (
        select po.id, po.amount, po.note, po.created_at as "createdAt"
        from public.teacher_payouts po
        where po.teacher_id = v_uid
        limit 20
      ) y
    ), '[]'::jsonb)
  );
end;
$$;

grant execute on function public.teacher_commission_summary() to authenticated;

-- 9) ملف المعلم العام: يعرض محفظة المنصة للدفع -----------------------------
create or replace function public.teacher_public_profile(p_teacher uuid)
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'id', p.id,
    'name', coalesce(nullif(p.full_name, ''), p.username, 'معلم'),
    'username', p.username,
    'photo', p.photo_url,
    'specialization', coalesce(p.specialization, ''),
    'headline', coalesce(tp.headline, ''),
    'about', coalesce(nullif(tp.about, ''), nullif(p.bio, ''), ''),
    'subjects', coalesce(tp.subjects, ''),
    'experience', coalesce(tp.experience_years, 0),
    'contentPrice', coalesce(tp.content_price, 0),
    'contentDays', coalesce(tp.content_days, 30),
    'sessionPrice', coalesce(tp.session_price, 0),
    'paymentNote', coalesce(tp.payment_note, ''),
    'wallet', coalesce(
      (select nullif(btrim(platform_wallet), '') from public.platform_settings where id = true),
      '01063089918'),
    'isPublic', coalesce(tp.is_public, true),
    'studentsCount', (
      select count(distinct m.student_id) from public.class_members m
      join public.classes c on c.id = m.class_id
      where c.teacher_id = p.id
    ),
    'classes', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', c.id,
               'name', c.name,
               'gradeLevel', coalesce(c.grade_level, ''),
               'description', coalesce(c.description, ''),
               'studentsCount', (select count(*) from public.class_members m where m.class_id = c.id),
               'joined', exists (select 1 from public.class_members m where m.class_id = c.id and m.student_id = auth.uid()),
               'requestStatus', (select jr.status from public.join_requests jr where jr.class_id = c.id and jr.student_id = auth.uid())
             ) order by c.name)
      from public.classes c
      where c.teacher_id = p.id and c.is_active
    ), '[]'::jsonb),
    'previews', coalesce((
      select jsonb_agg(jsonb_build_object(
               'title', l.title,
               'content', coalesce(l.content, ''),
               'className', c.name
             ) order by l.created_at desc)
      from public.lessons l
      join public.classes c on c.id = l.class_id
      where c.teacher_id = p.id and l.is_preview and l.is_published
    ), '[]'::jsonb),
    'files', coalesce((
      select jsonb_agg(jsonb_build_object(
               'title', m.title,
               'fileName', coalesce(m.file_name, ''),
               'type', coalesce(m.mime_type, ''),
               'size', coalesce(m.size_bytes, 0),
               'className', c.name
             ) order by m.created_at desc)
      from public.materials m
      join public.classes c on c.id = m.class_id
      where c.teacher_id = p.id and m.is_preview
    ), '[]'::jsonb),
    'myRequest', (
      select jsonb_build_object('id', r.id, 'kind', r.kind, 'status', r.status, 'price', r.price, 'days', r.days,
                                'createdAt', r.created_at)
      from public.subscription_requests r
      where r.teacher_id = p.id and r.student_id = auth.uid()
      order by r.created_at desc limit 1
    ),
    'mySubscription', (
      select jsonb_build_object('kind', s.kind, 'status', s.status, 'startsOn', s.starts_on,
                                'endsOn', s.ends_on, 'price', s.price)
      from public.teacher_subscriptions s
      where s.teacher_id = p.id and s.student_id = auth.uid()
      order by s.updated_at desc limit 1
    ),
    'canChat', public.student_can_chat(p.id)
  )
  from public.profiles p
  left join public.teacher_profiles tp on tp.teacher_id = p.id
  where p.id = p_teacher and p.role = 'teacher';
$$;

grant execute on function public.teacher_public_profile(uuid) to authenticated;

-- 10) لوحة اشتراكات المعلم: الإيراد بقى بنصيبه من الدفعات -------------------
create or replace function public.teacher_subscription_board()
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid    uuid := auth.uid();
  v_pct    numeric;
  v_total  numeric;
  v_share  numeric;
  v_plat   numeric;
  v_paid   numeric;
begin
  perform public.expire_subscriptions();

  select coalesce(platform_commission_pct, 20) into v_pct
    from public.platform_settings where id = true;
  v_pct := coalesce(v_pct, 20);

  select coalesce(sum(amount), 0),
         coalesce(sum(coalesce(teacher_share, 0)), 0),
         coalesce(sum(coalesce(platform_share, 0)), 0)
    into v_total, v_share, v_plat
    from public.payments where teacher_id = v_uid and status = 'confirmed';

  select coalesce(sum(amount), 0) into v_paid
    from public.teacher_payouts where teacher_id = v_uid;

  return jsonb_build_object(
    'requests', coalesce((
      select jsonb_agg(row_to_json(r) order by r."createdAt" desc)
      from (
        select sr.id, sr.kind, sr.status, sr.price, sr.days, sr.note,
               sr.created_at as "createdAt",
               sr.student_id as "studentId",
               coalesce(nullif(sp.full_name, ''), sp.username, 'طالب') as "studentName",
               coalesce(sp.username, '') as username,
               coalesce(sp.email, '') as email
        from public.subscription_requests sr
        join public.profiles sp on sp.id = sr.student_id
        where sr.teacher_id = v_uid
      ) r
    ), '[]'::jsonb),
    'payments', coalesce((
      select jsonb_agg(row_to_json(pay) order by pay."submittedAt" desc)
      from (
        select pm.id, pm.kind, pm.amount, pm.status, pm.reference, pm.proof_path as "proofPath",
               pm.note, pm.submitted_at as "submittedAt", pm.decided_at as "decidedAt",
               pm.decision_note as "decisionNote",
               pm.platform_pct as "platformPct", pm.platform_share as "platformShare",
               pm.teacher_share as "teacherShare", (pm.payout_id is not null) as "paidOut",
               pm.student_id as "studentId",
               coalesce(nullif(sp.full_name, ''), sp.username, 'طالب') as "studentName"
        from public.payments pm
        join public.profiles sp on sp.id = pm.student_id
        where pm.teacher_id = v_uid
      ) pay
    ), '[]'::jsonb),
    'subscribers', coalesce((
      select jsonb_agg(row_to_json(s) order by s."endsOn" desc nulls first)
      from (
        select ts.id, ts.kind, ts.status, ts.price, ts.starts_on as "startsOn", ts.ends_on as "endsOn",
               ts.renewals, ts.student_id as "studentId",
               coalesce(nullif(sp.full_name, ''), sp.username, 'طالب') as "studentName",
               (ts.status = 'active' and (ts.ends_on is null or ts.ends_on >= current_date)) as "canChat"
        from public.teacher_subscriptions ts
        join public.profiles sp on sp.id = ts.student_id
        where ts.teacher_id = v_uid
      ) s
    ), '[]'::jsonb),
    'revenue', jsonb_build_object(
      'confirmed', v_total,
      'teacherShare', v_share,
      'platformShare', v_plat,
      'paidOut', v_paid,
      'due', v_share - v_paid,
      'platformPct', v_pct,
      'commissionMode', 'percent',
      'teacherPct', 100 - v_pct
    )
  );
end;
$$;

grant execute on function public.teacher_subscription_board() to authenticated;

-- 10) صفحة الرصيد: ملخص لكل دور --------------------------------------------
create or replace function public.wallet_summary()
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid    uuid := auth.uid();
  v_role   text;
  v_pct    numeric := 20;
  v_wallet text := '01063089918';
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;

  select coalesce(platform_commission_pct, 20),
         coalesce(nullif(btrim(platform_wallet), ''), '01063089918')
    into v_pct, v_wallet
    from public.platform_settings where id = true;
  v_pct := coalesce(v_pct, 20);
  v_wallet := coalesce(v_wallet, '01063089918');

  select role into v_role from public.profiles where id = v_uid;

  if v_role = 'manager' then
    return jsonb_build_object(
      'role', 'manager',
      'pct', v_pct,
      'wallet', v_wallet,
      'totals', jsonb_build_object(
        'confirmed', coalesce((select sum(amount) from public.payments where status = 'confirmed'), 0),
        'platform', coalesce((select sum(coalesce(platform_share, 0)) from public.payments where status = 'confirmed'), 0),
        'teachers', coalesce((select sum(coalesce(teacher_share, 0)) from public.payments where status = 'confirmed'), 0),
        'paidOut', coalesce((select sum(amount) from public.teacher_payouts), 0),
        'due', coalesce((select sum(coalesce(teacher_share, 0)) from public.payments
                          where status = 'confirmed' and payout_id is null), 0),
        'pending', coalesce((select sum(amount) from public.payments where status = 'submitted'), 0),
        'pendingCount', coalesce((select count(*) from public.payments where status = 'submitted'), 0),
        'teachersCount', coalesce((select count(*) from public.profiles where role = 'teacher'), 0)
      )
    );
  end if;

  if v_role = 'teacher' then
    return jsonb_build_object(
      'role', 'teacher',
      'pct', v_pct,
      'total', coalesce((select sum(amount) from public.payments
                          where teacher_id = v_uid and status = 'confirmed'), 0),
      'platform', coalesce((select sum(coalesce(platform_share, 0)) from public.payments
                             where teacher_id = v_uid and status = 'confirmed'), 0),
      'share', coalesce((select sum(coalesce(teacher_share, 0)) from public.payments
                          where teacher_id = v_uid and status = 'confirmed'), 0),
      'paidOut', coalesce((select sum(amount) from public.teacher_payouts
                            where teacher_id = v_uid), 0),
      'due', coalesce((select sum(coalesce(teacher_share, 0)) from public.payments
                        where teacher_id = v_uid and status = 'confirmed' and payout_id is null), 0),
      'pending', coalesce((select sum(amount) from public.payments
                            where teacher_id = v_uid and status = 'submitted'), 0),
      'students', coalesce((select count(distinct student_id) from public.teacher_subscriptions
                             where teacher_id = v_uid), 0),
      'activeSubs', coalesce((select count(*) from public.teacher_subscriptions
                               where teacher_id = v_uid and status = 'active'), 0)
    );
  end if;

  if v_role = 'student' then
    return jsonb_build_object(
      'role', 'student',
      'paid', coalesce((select sum(amount) from public.payments
                         where student_id = v_uid and status = 'confirmed'), 0),
      'pending', coalesce((select sum(amount) from public.payments
                            where student_id = v_uid and status = 'submitted'), 0),
      'rejected', coalesce((select count(*) from public.payments
                             where student_id = v_uid and status = 'rejected'), 0),
      'subs', coalesce((
        select jsonb_agg(row_to_json(x) order by x."teacherName")
        from (
          select ts.id,
                 ts.kind,
                 ts.status,
                 ts.price,
                 ts.starts_on as "startsOn",
                 ts.ends_on as "endsOn",
                 ts.renewals,
                 ts.teacher_id as "teacherId",
                 coalesce(nullif(tp.full_name, ''), tp.username, 'معلم') as "teacherName",
                 (ts.status = 'active' and (ts.ends_on is null or ts.ends_on >= current_date)) as "canChat"
          from public.teacher_subscriptions ts
          join public.profiles tp on tp.id = ts.teacher_id
          where ts.student_id = v_uid
        ) x
      ), '[]'::jsonb)
    );
  end if;

  if v_role = 'parent' then
    return jsonb_build_object(
      'role', 'parent',
      'spent', coalesce((
        select sum(pm.amount) from public.payments pm
        join public.parent_links pl on pl.student_id = pm.student_id
        where pl.parent_id = v_uid and pl.status = 'approved' and pm.status = 'confirmed'), 0),
      'pending', coalesce((
        select sum(pm.amount) from public.payments pm
        join public.parent_links pl on pl.student_id = pm.student_id
        where pl.parent_id = v_uid and pl.status = 'approved' and pm.status = 'submitted'), 0),
      'children', coalesce((
        select jsonb_agg(row_to_json(c) order by c."studentName")
        from (
          select sp.id as "studentId",
                 coalesce(nullif(sp.full_name, ''), sp.username, 'طالب') as "studentName",
                 coalesce((select sum(pm.amount) from public.payments pm
                            where pm.student_id = sp.id and pm.status = 'confirmed'), 0) as "total",
                 coalesce((select sum(pm.amount) from public.payments pm
                            where pm.student_id = sp.id and pm.status = 'submitted'), 0) as "pending",
                 coalesce((select count(*) from public.teacher_subscriptions ts
                            where ts.student_id = sp.id and ts.status = 'active'), 0) as "activeSubs"
          from public.profiles sp
          join public.parent_links pl on pl.student_id = sp.id
          where pl.parent_id = v_uid and pl.status = 'approved'
        ) c
      ), '[]'::jsonb)
    );
  end if;

  return jsonb_build_object('role', coalesce(v_role, 'other'));
end;
$$;

grant execute on function public.wallet_summary() to authenticated;

-- 11) سجل الحركات: دفعات + تحويلات، لكل دور اللي يخصه -----------------------
create or replace function public.wallet_ledger(p_filter text default 'all')
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid    uuid := auth.uid();
  v_role   text;
  v_filter text := lower(coalesce(nullif(btrim(p_filter), ''), 'all'));
  v_out    jsonb;
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;
  if v_filter not in ('all', 'paid', 'pending', 'rejected', 'payout') then
    raise exception 'invalid_filter';
  end if;

  select role into v_role from public.profiles where id = v_uid;

  with visible_payments as (
    select pm.*
    from public.payments pm
    where case v_role
            when 'manager' then true
            when 'teacher' then pm.teacher_id = v_uid
            when 'student' then pm.student_id = v_uid
            when 'parent' then exists (
              select 1 from public.parent_links pl
              where pl.parent_id = v_uid and pl.student_id = pm.student_id and pl.status = 'approved')
            else false
          end
  ),
  events as (
    select 'payment'::text as type,
           case vp.status when 'confirmed' then 'paid' when 'rejected' then 'rejected' else 'pending' end as status,
           vp.amount,
           coalesce(vp.decided_at, vp.submitted_at) as ts,
           vp.submitted_at as submitted_at,
           vp.kind,
           vp.reference,
           vp.proof_path,
           coalesce(vp.decision_note, vp.note) as note,
           coalesce(nullif(st.full_name, ''), st.username, 'طالب') as student_name,
           coalesce(nullif(te.full_name, ''), te.username, 'معلم') as teacher_name,
           coalesce(nullif(ac.full_name, ''), ac.username) as actor_name
    from visible_payments vp
    join public.profiles st on st.id = vp.student_id
    join public.profiles te on te.id = vp.teacher_id
    left join public.profiles ac on ac.id = vp.decided_by

    union all

    select 'payout'::text,
           'payout'::text,
           po.amount,
           po.created_at,
           po.created_at,
           null,
           null,
           null,
           po.note,
           null,
           coalesce(nullif(t.full_name, ''), t.username, 'معلم'),
           coalesce(nullif(ac.full_name, ''), ac.username)
    from public.teacher_payouts po
    join public.profiles t on t.id = po.teacher_id
    left join public.profiles ac on ac.id = po.created_by
    where v_role = 'manager' or (v_role = 'teacher' and po.teacher_id = v_uid)
  )
  select coalesce(jsonb_agg(row_to_json(e) order by e.ts desc), '[]'::jsonb)
    into v_out
  from (
    select e.* from events e
    where v_filter = 'all' or e.status = v_filter
    order by e.ts desc
    limit 200
  ) e;

  return coalesce(v_out, '[]'::jsonb);
end;
$$;

grant execute on function public.wallet_ledger(text) to authenticated;

-- 12) ملف الطالب الشخصي (للمعلم اللي له علاقة بالطالب، المدير، ولي الأمر) ----
create or replace function public.student_profile(p_student uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid       uuid := auth.uid();
  v_role      text;
  v_rel       text;
  v_st        public.profiles;
  v_classes   jsonb;
  v_grade     text;
  v_sub       jsonb := null;
  v_pay       jsonb := null;
  v_email     text := null;
  v_phone     text := null;
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;

  select * into v_st from public.profiles where id = p_student;
  if v_st.id is null or v_st.role is distinct from 'student' then
    raise exception 'student_not_found';
  end if;

  select role into v_role from public.profiles where id = v_uid;

  if public.is_manager() then
    v_rel := 'manager';
  elsif v_uid = p_student then
    v_rel := 'self';
  elsif exists (
    select 1 from public.class_members m
    join public.classes c on c.id = m.class_id
    where m.student_id = p_student and c.teacher_id = v_uid
  ) or exists (
    select 1 from public.subscription_requests sr
    where sr.student_id = p_student and sr.teacher_id = v_uid
  ) or exists (
    select 1 from public.teacher_subscriptions ts
    where ts.student_id = p_student and ts.teacher_id = v_uid
  ) then
    v_rel := 'teacher';
  elsif exists (
    select 1 from public.parent_links pl
    where pl.parent_id = v_uid and pl.student_id = p_student and pl.status = 'approved'
  ) then
    v_rel := 'parent';
  else
    raise exception 'not_allowed';
  end if;

  -- الفصول: المعلم يشوف الفصول المشتركة بينه وبين الطالب بس
  select coalesce(jsonb_agg(row_to_json(c) order by c."name"), '[]'::jsonb),
         coalesce(string_agg(distinct nullif(c."gradeLevel", ''), ' · '), '')
    into v_classes, v_grade
  from (
    select cl.id,
           cl.name,
           coalesce(cl.grade_level, '') as "gradeLevel",
           (select min(m.joined_at) from public.class_members m
             where m.class_id = cl.id and m.student_id = p_student) as "joinedAt",
           coalesce(nullif(t.full_name, ''), t.username, 'معلم') as "teacherName"
    from public.class_members m
    join public.classes cl on cl.id = m.class_id
    join public.profiles t on t.id = cl.teacher_id
    where m.student_id = p_student
      and (v_rel <> 'teacher' or cl.teacher_id = v_uid)
  ) c;

  if v_rel in ('manager', 'self', 'parent') then
    v_email := v_st.email;
  end if;
  if v_rel in ('manager', 'self', 'parent', 'teacher') then
    v_phone := nullif(btrim(coalesce(v_st.phone, '')), '');
  end if;

  if v_rel = 'teacher' then
    select jsonb_build_object(
             'status', ts.status,
             'kind', ts.kind,
             'price', ts.price,
             'startsOn', ts.starts_on,
             'endsOn', ts.ends_on,
             'renewals', ts.renewals,
             'canChat', (ts.status = 'active' and (ts.ends_on is null or ts.ends_on >= current_date))
           )
      into v_sub
      from public.teacher_subscriptions ts
     where ts.teacher_id = v_uid and ts.student_id = p_student
     limit 1;

    select jsonb_build_object(
             'count', count(*),
             'confirmed', coalesce(sum(case when pm.status = 'confirmed' then pm.amount else 0 end), 0),
             'pending', coalesce(sum(case when pm.status = 'submitted' then pm.amount else 0 end), 0),
             'lastAt', max(pm.submitted_at)
           )
      into v_pay
      from public.payments pm
     where pm.teacher_id = v_uid and pm.student_id = p_student;
  elsif v_rel in ('manager', 'parent', 'self') then
    select jsonb_build_object(
             'count', count(*),
             'confirmed', coalesce(sum(case when pm.status = 'confirmed' then pm.amount else 0 end), 0),
             'pending', coalesce(sum(case when pm.status = 'submitted' then pm.amount else 0 end), 0),
             'lastAt', max(pm.submitted_at)
           )
      into v_pay
      from public.payments pm
     where pm.student_id = p_student;
  end if;

  return jsonb_build_object(
    'relation', v_rel,
    'id', v_st.id,
    'fullName', coalesce(nullif(v_st.full_name, ''), v_st.username, 'طالب'),
    'username', v_st.username,
    'email', v_email,
    'phone', v_phone,
    'bio', coalesce(nullif(v_st.bio, ''), ''),
    'photo', v_st.photo_url,
    'joinedAt', v_st.created_at,
    'gradeLevel', coalesce(v_grade, ''),
    'status', v_st.status,
    'classes', coalesce(v_classes, '[]'::jsonb),
    'subscription', v_sub,
    'payments', v_pay,
    'activeSubs', coalesce((select count(*) from public.teacher_subscriptions ts
                             where ts.student_id = p_student and ts.status = 'active'
                               and (ts.ends_on is null or ts.ends_on >= current_date)), 0)
  );
end;
$$;

grant execute on function public.student_profile(uuid) to authenticated;

-- 13) الاشتراك المجاني: مدة محددة زي المدفوع (مش مفتوح للأبد) -----------------
create or replace function public.decide_subscription_request(p_request uuid, p_approve boolean default true, p_note text default null)
returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_req   public.subscription_requests;
  v_label text;
  v_days  integer;
begin
  if auth.uid() is null then
    raise exception 'not_authenticated';
  end if;

  select * into v_req from public.subscription_requests where id = p_request;
  if v_req.id is null then
    raise exception 'request_not_found';
  end if;

  if not (v_req.teacher_id = auth.uid() or public.is_manager()) then
    raise exception 'not_your_request';
  end if;

  v_label := case when v_req.kind = 'content' then 'المحتوى' else 'الحصة' end;
  v_days  := coalesce(nullif(v_req.days, 0), 30);

  if coalesce(p_approve, true) then
    if coalesce(v_req.price, 0) <= 0 then
      -- مجاني: الاشتراك بيفتح على طول بعد الموافقة، وبنفس مدة الطلب
      insert into public.teacher_subscriptions (teacher_id, student_id, kind, status, price, starts_on, ends_on, renewals)
      values (v_req.teacher_id, v_req.student_id, v_req.kind, 'active', 0, current_date, current_date + v_days, 0)
      on conflict (teacher_id, student_id, kind) do update
         set status     = 'active',
             price      = 0,
             starts_on  = least(public.teacher_subscriptions.starts_on, current_date),
             ends_on    = greatest(coalesce(public.teacher_subscriptions.ends_on, current_date), current_date) + v_days,
             renewals   = public.teacher_subscriptions.renewals + 1,
             updated_at = now();

      update public.subscription_requests
         set status = 'active', decided_at = now(), decided_by = auth.uid(), note = coalesce(p_note, note)
       where id = p_request;

      insert into public.notifications (recipient_id, sender_id, title, body, kind)
      values (v_req.student_id, auth.uid(), 'تم قبول اشتراكك',
              'اشتراك ' || v_label || ' اتفتح لمدة ' || v_days || ' يوم — الشات مع المعلم بقى متاح.', 'subscription');

      return 'active';
    end if;

    update public.subscription_requests
       set status = 'approved', decided_at = now(), decided_by = auth.uid(), note = coalesce(p_note, note)
     where id = p_request;

    insert into public.notifications (recipient_id, sender_id, title, body, kind)
    values (v_req.student_id, auth.uid(), 'تم قبول طلب الاشتراك',
            'حوّل ' || v_req.price || ' جنيه فودافون كاش وابعت صورة التحويل عشان يتفعّل اشتراك ' || v_label || '.', 'subscription');

    return 'approved';
  end if;

  update public.subscription_requests
     set status = 'rejected', decided_at = now(), decided_by = auth.uid(), note = coalesce(p_note, note)
   where id = p_request;

  insert into public.notifications (recipient_id, sender_id, title, body, kind)
  values (v_req.student_id, auth.uid(), 'طلب الاشتراك اترفض',
          'طلب اشتراك ' || v_label || ' اترفض.', 'subscription');

  return 'rejected';
end;
$$;

grant execute on function public.decide_subscription_request(uuid, boolean, text) to authenticated;

-- 14) طلب الاشتراك: منع التكرار للنوع نفسه بس (المحتوى والحصة مستقلين) --------
create or replace function public.request_subscription(p_teacher uuid, p_kind text default 'content', p_note text default null)
returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid   uuid := auth.uid();
  v_role  public.user_role;
  v_name  text;
  v_tp    public.teacher_profiles;
  v_price numeric := 0;
  v_days  integer := 30;
  v_kind  text := coalesce(nullif(p_kind, ''), 'content');
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;

  select role, coalesce(nullif(full_name, ''), username) into v_role, v_name
    from public.profiles where id = v_uid;

  if v_role is distinct from 'student' then
    raise exception 'not_a_student';
  end if;

  if v_kind not in ('content', 'session') then
    raise exception 'invalid_kind';
  end if;

  if not exists (
    select 1 from public.profiles p where p.id = p_teacher and p.role = 'teacher' and p.status = 'active'
  ) then
    raise exception 'teacher_not_found';
  end if;

  select * into v_tp from public.teacher_profiles where teacher_id = p_teacher;
  if v_kind = 'content' then
    v_price := coalesce(v_tp.content_price, 0);
    v_days  := coalesce(v_tp.content_days, 30);
  else
    v_price := coalesce(v_tp.session_price, 0);
    v_days  := 1;
  end if;

  -- الاشتراك الساري بيمنع طلب نفس النوع بس (المحتوى والحصة حاجتين مستقلتين)
  if exists (
    select 1 from public.teacher_subscriptions s
    where s.teacher_id = p_teacher and s.student_id = v_uid
      and s.kind = v_kind
      and s.status = 'active' and (s.ends_on is null or s.ends_on >= current_date)
  ) then
    raise exception 'already_subscribed';
  end if;

  insert into public.subscription_requests (teacher_id, student_id, kind, price, days, status, note)
  values (p_teacher, v_uid, v_kind, v_price, v_days, 'pending', nullif(btrim(coalesce(p_note, '')), ''))
  on conflict (teacher_id, student_id, kind) do update
     set price      = excluded.price,
         days       = excluded.days,
         status     = 'pending',
         note       = excluded.note,
         created_at = now(),
         decided_at = null,
         decided_by = null;

  insert into public.notifications (recipient_id, sender_id, title, body, kind)
  values (p_teacher, v_uid, 'طلب اشتراك جديد',
          coalesce(v_name, 'طالب') || ' طلب اشتراك ' ||
          case when v_kind = 'content' then 'المحتوى' else 'الحصة' end, 'subscription');

  return 'pending';
end;
$$;

grant execute on function public.request_subscription(uuid, text, text) to authenticated;

-- إرجاع الإعداد الافتراضي بعد ما خلصنا
set check_function_bodies = on;

-- ---------------------------------------------------------------------------
-- 12) المرحلة 6: طلبات سحب رصيد المعلم + متجر الكورسات
--
--  السحب: المعلم بيطلب سحب من المتاح (نصيبه − اللي اتحوّل − الطلبات المعلّقة)،
--  والطلب بيفضل معلّق لحد ما المدير يوافق أو يرفض. الموافقة بتسجل تحويل فعلي،
--  والرفض بيرجّع المبلغ للمتاح.
--
--  الكورسات: المعلم بينشئ كورس (سعر أو مجاني) ودروس، وينشره في متجر المنصة،
--  والطالب بيشتريه بنفس مسار الدفع اليدوي (تحويل على محفظة المنصة + صورة)،
--  والمدير هو اللي بيأكد، والنسبة بتتحسب وقت التأكيد زي الاشتراكات.
-- ---------------------------------------------------------------------------
set check_function_bodies = off;

-- 1) جدول طلبات السحب -------------------------------------------------------
create table if not exists public.teacher_withdrawals (
  id           uuid primary key default gen_random_uuid(),
  teacher_id   uuid not null references public.profiles (id) on delete cascade,
  amount       numeric(10, 2) not null check (amount > 0),
  wallet       text not null,
  status       text not null default 'pending',
  reference    text,
  note         text,
  requested_at timestamptz not null default now(),
  decided_at   timestamptz,
  decided_by   uuid references public.profiles (id) on delete set null
);

create index if not exists teacher_withdrawals_teacher_idx
  on public.teacher_withdrawals (teacher_id, requested_at desc);
create index if not exists teacher_withdrawals_status_idx
  on public.teacher_withdrawals (status, requested_at desc);

alter table public.teacher_payouts add column if not exists reference text;
alter table public.teacher_payouts add column if not exists withdrawal_id uuid;

do $$ begin
  alter table public.teacher_payouts add constraint teacher_payouts_withdrawal_fk
    foreign key (withdrawal_id) references public.teacher_withdrawals (id) on delete set null;
exception when duplicate_object then null; end $$;

alter table public.teacher_withdrawals enable row level security;

drop policy if exists teacher_withdrawals_select on public.teacher_withdrawals;
create policy teacher_withdrawals_select on public.teacher_withdrawals for select to authenticated
  using (teacher_id = auth.uid() or public.is_manager());

grant select on public.teacher_withdrawals to authenticated;

-- 2) المتاح للمعلم: نصيبه − اللي اتحوّل − الطلبات المعلّقة -------------------
create or replace function public.teacher_due(p_teacher uuid)
returns numeric
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select coalesce((
           select sum(coalesce(teacher_share, 0)) from public.payments
            where teacher_id = p_teacher and status = 'confirmed'), 0)
       - coalesce((select sum(amount) from public.teacher_payouts
                    where teacher_id = p_teacher), 0)
       - coalesce((select sum(amount) from public.teacher_withdrawals
                    where teacher_id = p_teacher and status = 'pending'), 0);
$$;

grant execute on function public.teacher_due(uuid) to authenticated;

-- 3) طلب سحب (المعلم) -------------------------------------------------------
create or replace function public.request_withdrawal(p_amount numeric, p_wallet text)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid     uuid := auth.uid();
  v_amount  numeric := round(coalesce(p_amount, 0), 2);
  v_wallet  text := nullif(btrim(coalesce(p_wallet, '')), '');
  v_due     numeric;
  v_id      uuid;
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;

  if not exists (select 1 from public.profiles where id = v_uid and role = 'teacher') then
    raise exception 'not_a_teacher';
  end if;

  if v_amount <= 0 then
    raise exception 'invalid_amount';
  end if;

  if v_wallet is null then
    raise exception 'wallet_required';
  end if;

  v_due := public.teacher_due(v_uid);
  if v_amount > v_due then
    raise exception 'amount_exceeds_due';
  end if;

  insert into public.teacher_withdrawals (teacher_id, amount, wallet)
  values (v_uid, v_amount, v_wallet)
  returning id into v_id;

  insert into public.notifications (recipient_id, sender_id, title, body, kind)
  select p.id, v_uid, 'طلب سحب جديد',
         coalesce(nullif(pr.full_name, ''), pr.username, 'معلم') || ' طلب سحب ' || v_amount || ' جنيه.', 'withdrawal'
    from public.profiles p
    join public.profiles pr on pr.id = v_uid
   where p.role = 'manager';

  return v_id;
end;
$$;

grant execute on function public.request_withdrawal(numeric, text) to authenticated;

-- 4) قرار المدير على طلب السحب ---------------------------------------------
create or replace function public.decide_withdrawal(p_id uuid, p_approve boolean default true, p_reference text default null)
returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_w    public.teacher_withdrawals;
  v_ref  text := nullif(btrim(coalesce(p_reference, '')), '');
begin
  if not public.is_manager() then
    raise exception 'manager_only';
  end if;

  select * into v_w from public.teacher_withdrawals where id = p_id;
  if v_w.id is null then
    raise exception 'withdrawal_not_found';
  end if;
  if v_w.status <> 'pending' then
    raise exception 'already_decided';
  end if;

  if coalesce(p_approve, true) then
    update public.teacher_withdrawals
       set status = 'approved', decided_at = now(), decided_by = auth.uid(), reference = v_ref
     where id = p_id;

    insert into public.teacher_payouts (teacher_id, amount, note, reference, created_by, withdrawal_id)
    values (v_w.teacher_id, v_w.amount,
            'سحب بطلب المعلم على محفظة ' || v_w.wallet, v_ref, auth.uid(), p_id);

    insert into public.notifications (recipient_id, sender_id, title, body, kind)
    values (v_w.teacher_id, auth.uid(), 'تم تحويل طلب السحب',
            'المنصة حوّلت لك ' || v_w.amount || ' جنيه على محفظتك.', 'payout');

    return 'approved';
  end if;

  update public.teacher_withdrawals
     set status = 'rejected', decided_at = now(), decided_by = auth.uid(), reference = v_ref
   where id = p_id;

  insert into public.notifications (recipient_id, sender_id, title, body, kind)
  values (v_w.teacher_id, auth.uid(), 'طلب السحب اترفض',
          'طلب سحب ' || v_w.amount || ' جنيه اترفض، والمبلغ رجع للمتاح عندك.', 'payout');

  return 'rejected';
end;
$$;

grant execute on function public.decide_withdrawal(uuid, boolean, text) to authenticated;

-- 5) التحويل المباشر من المدير (بدون طلب) — بيستخدم نفس حساب المتاح ---------
create or replace function public.record_teacher_payout(p_teacher uuid, p_note text default null)
returns numeric
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_due numeric;
begin
  if not public.is_manager() then
    raise exception 'not_allowed';
  end if;

  v_due := public.teacher_due(p_teacher);
  if v_due <= 0 then
    raise exception 'nothing_due';
  end if;

  insert into public.teacher_payouts (teacher_id, amount, note, created_by)
  values (p_teacher, v_due, nullif(btrim(coalesce(p_note, '')), ''), auth.uid());

  insert into public.notifications (recipient_id, sender_id, title, body, kind)
  values (p_teacher, auth.uid(), 'اتحوّل لك مستحقاتك',
          'المنصة حوّلت لك ' || v_due || ' جنيه.', 'payout');

  return v_due;
end;
$$;

grant execute on function public.record_teacher_payout(uuid, text) to authenticated;

-- 6) لوحة السحوبات للمدير ---------------------------------------------------
create or replace function public.manager_withdrawals_board()
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if not public.is_manager() then
    raise exception 'not_allowed';
  end if;

  return jsonb_build_object(
    'pending', coalesce((
      select jsonb_agg(row_to_json(x) order by x."requestedAt")
      from (
        select w.id, w.amount, w.wallet, w.status, w.reference, w.note,
               w.requested_at as "requestedAt",
               w.teacher_id as "teacherId",
               coalesce(nullif(p.full_name, ''), p.username, 'معلم') as "teacherName",
               public.teacher_due(w.teacher_id) as "teacherDue"
        from public.teacher_withdrawals w
        join public.profiles p on p.id = w.teacher_id
        where w.status = 'pending'
      ) x
    ), '[]'::jsonb),
    'history', coalesce((
      select jsonb_agg(row_to_json(y) order by y."requestedAt" desc)
      from (
        select w.id, w.amount, w.wallet, w.status, w.reference,
               w.requested_at as "requestedAt", w.decided_at as "decidedAt",
               coalesce(nullif(p.full_name, ''), p.username, 'معلم') as "teacherName",
               coalesce(nullif(m.full_name, ''), m.username) as "decidedByName"
        from public.teacher_withdrawals w
        join public.profiles p on p.id = w.teacher_id
        left join public.profiles m on m.id = w.decided_by
        where w.status <> 'pending'
        limit 40
      ) y
    ), '[]'::jsonb)
  );
end;
$$;

grant execute on function public.manager_withdrawals_board() to authenticated;

-- 7) سحوبات المعلم (لتاب مستحقاتي) -----------------------------------------
create or replace function public.teacher_withdrawals()
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;

  return jsonb_build_object(
    'available', public.teacher_due(v_uid),
    'requests', coalesce((
      select jsonb_agg(row_to_json(x) order by x."requestedAt" desc)
      from (
        select w.id, w.amount, w.wallet, w.status, w.reference, w.note,
               w.requested_at as "requestedAt", w.decided_at as "decidedAt"
        from public.teacher_withdrawals w
        where w.teacher_id = v_uid
        limit 30
      ) x
    ), '[]'::jsonb)
  );
end;
$$;

grant execute on function public.teacher_withdrawals() to authenticated;


-- 8) حساب المستحق بقى على أساس سجل التحويلات + السحوبات المعلّقة -------------
--    (بدل ما نعلّم الدفعات نفسها، عشان السحب ممكن يكون جزء من المستحق)
create or replace function public.teacher_commission_summary()
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;

  return jsonb_build_object(
    'pct', coalesce((select platform_commission_pct from public.platform_settings where id = true), 20),
    'total', coalesce((select sum(amount) from public.payments
                        where teacher_id = v_uid and status = 'confirmed'), 0),
    'platform', coalesce((select sum(coalesce(platform_share, 0)) from public.payments
                           where teacher_id = v_uid and status = 'confirmed'), 0),
    'share', coalesce((select sum(coalesce(teacher_share, 0)) from public.payments
                        where teacher_id = v_uid and status = 'confirmed'), 0),
    'paidOut', coalesce((select sum(amount) from public.teacher_payouts
                          where teacher_id = v_uid), 0),
    'due', public.teacher_due(v_uid),
    'pendingWithdrawals', coalesce((select sum(amount) from public.teacher_withdrawals
                                     where teacher_id = v_uid and status = 'pending'), 0),
    'students', coalesce((select count(distinct student_id) from public.teacher_subscriptions
                           where teacher_id = v_uid), 0),
    'activeSubs', coalesce((select count(*) from public.teacher_subscriptions
                             where teacher_id = v_uid and status = 'active'), 0),
    'payments', coalesce((
      select jsonb_agg(row_to_json(x) order by x."submittedAt" desc)
      from (
        select pm.id, pm.kind, pm.amount, pm.status,
               pm.student_id as "studentId",
               pm.platform_pct as "platformPct",
               pm.platform_share as "platformShare",
               pm.teacher_share as "teacherShare",
               (pm.payout_id is not null) as "paidOut",
               pm.submitted_at as "submittedAt",
               coalesce(nullif(sp.full_name, ''), sp.username, 'طالب') as "studentName"
        from public.payments pm
        join public.profiles sp on sp.id = pm.student_id
        where pm.teacher_id = v_uid
        limit 30
      ) x
    ), '[]'::jsonb),
    'payouts', coalesce((
      select jsonb_agg(row_to_json(y) order by y."createdAt" desc)
      from (
        select po.id, po.amount, po.note, po.created_at as "createdAt"
        from public.teacher_payouts po
        where po.teacher_id = v_uid
        limit 20
      ) y
    ), '[]'::jsonb)
  );
end;
$$;

create or replace function public.manager_commission_board()
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_pct    numeric;
  v_wallet text;
begin
  if not public.is_manager() then
    raise exception 'not_allowed';
  end if;

  select coalesce(platform_commission_pct, 20),
         coalesce(nullif(btrim(platform_wallet), ''), '01063089918')
    into v_pct, v_wallet
    from public.platform_settings where id = true;

  return jsonb_build_object(
    'pct', coalesce(v_pct, 20),
    'wallet', coalesce(v_wallet, '01063089918'),
    'totals', jsonb_build_object(
      'confirmed', coalesce((select sum(amount) from public.payments where status = 'confirmed'), 0),
      'platform', coalesce((select sum(coalesce(platform_share, 0)) from public.payments where status = 'confirmed'), 0),
      'teachers', coalesce((select sum(coalesce(teacher_share, 0)) from public.payments where status = 'confirmed'), 0),
      'paidOut', coalesce((select sum(amount) from public.teacher_payouts), 0),
      'due', coalesce((select sum(public.teacher_due(p.id)) from public.profiles p
                        where p.role = 'teacher'), 0),
      'pendingWithdrawals', coalesce((select sum(amount) from public.teacher_withdrawals
                                       where status = 'pending'), 0),
      'withdrawalsCount', coalesce((select count(*) from public.teacher_withdrawals
                                     where status = 'pending'), 0)
    ),
    'teachers', coalesce((
      select jsonb_agg(row_to_json(x) order by x."due" desc, x."teacherName")
      from (
        select p.id as "teacherId",
               coalesce(nullif(p.full_name, ''), p.username, 'معلم') as "teacherName",
               coalesce((select count(*) from public.teacher_subscriptions ts
                          where ts.teacher_id = p.id and ts.status = 'active'), 0) as "activeSubs",
               coalesce((select sum(pay.amount) from public.payments pay
                          where pay.teacher_id = p.id and pay.status = 'confirmed'), 0) as "total",
               coalesce((select sum(coalesce(pay.teacher_share, 0)) from public.payments pay
                          where pay.teacher_id = p.id and pay.status = 'confirmed'), 0) as "share",
               coalesce((select sum(pay.platform_share) from public.payments pay
                          where pay.teacher_id = p.id and pay.status = 'confirmed'), 0) as "platform",
               coalesce((select sum(po.amount) from public.teacher_payouts po
                          where po.teacher_id = p.id), 0) as "paidOut",
               public.teacher_due(p.id) as "due"
        from public.profiles p
        where p.role = 'teacher'
      ) x
    ), '[]'::jsonb),
    'pending', coalesce((
      select jsonb_agg(row_to_json(y) order by y."submittedAt" desc)
      from (
        select pm.id, pm.kind, pm.amount, pm.reference, pm.proof_path as "proofPath", pm.note,
               pm.submitted_at as "submittedAt",
               pm.student_id as "studentId",
               coalesce(nullif(st.full_name, ''), st.username, 'طالب') as "studentName",
               pm.teacher_id as "teacherId",
               coalesce(nullif(te.full_name, ''), te.username, 'معلم') as "teacherName"
        from public.payments pm
        join public.profiles st on st.id = pm.student_id
        join public.profiles te on te.id = pm.teacher_id
        where pm.status = 'submitted'
      ) y
    ), '[]'::jsonb),
    'payouts', coalesce((
      select jsonb_agg(row_to_json(z) order by z."createdAt" desc)
      from (
        select po.id, po.amount, po.note, po.created_at as "createdAt",
               po.teacher_id as "teacherId",
               coalesce(nullif(t.full_name, ''), t.username, 'معلم') as "teacherName"
        from public.teacher_payouts po
        join public.profiles t on t.id = po.teacher_id
        limit 20
      ) z
    ), '[]'::jsonb)
  );
end;
$$;

create or replace function public.teacher_subscription_board()
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid    uuid := auth.uid();
  v_pct    numeric;
  v_total  numeric;
  v_share  numeric;
  v_plat   numeric;
  v_paid   numeric;
begin
  perform public.expire_subscriptions();

  select coalesce(platform_commission_pct, 20) into v_pct
    from public.platform_settings where id = true;
  v_pct := coalesce(v_pct, 20);

  select coalesce(sum(amount), 0),
         coalesce(sum(coalesce(teacher_share, 0)), 0),
         coalesce(sum(coalesce(platform_share, 0)), 0)
    into v_total, v_share, v_plat
    from public.payments where teacher_id = v_uid and status = 'confirmed';

  select coalesce(sum(amount), 0) into v_paid
    from public.teacher_payouts where teacher_id = v_uid;

  return jsonb_build_object(
    'requests', coalesce((
      select jsonb_agg(row_to_json(r) order by r."createdAt" desc)
      from (
        select sr.id, sr.kind, sr.status, sr.price, sr.days, sr.note,
               sr.created_at as "createdAt",
               sr.student_id as "studentId",
               coalesce(nullif(sp.full_name, ''), sp.username, 'طالب') as "studentName",
               coalesce(sp.username, '') as username,
               coalesce(sp.email, '') as email
        from public.subscription_requests sr
        join public.profiles sp on sp.id = sr.student_id
        where sr.teacher_id = v_uid
      ) r
    ), '[]'::jsonb),
    'payments', coalesce((
      select jsonb_agg(row_to_json(pay) order by pay."submittedAt" desc)
      from (
        select pm.id, pm.kind, pm.amount, pm.status, pm.reference, pm.proof_path as "proofPath",
               pm.note, pm.submitted_at as "submittedAt", pm.decided_at as "decidedAt",
               pm.decision_note as "decisionNote",
               pm.platform_pct as "platformPct", pm.platform_share as "platformShare",
               pm.teacher_share as "teacherShare", (pm.payout_id is not null) as "paidOut",
               pm.student_id as "studentId",
               coalesce(nullif(sp.full_name, ''), sp.username, 'طالب') as "studentName"
        from public.payments pm
        join public.profiles sp on sp.id = pm.student_id
        where pm.teacher_id = v_uid
      ) pay
    ), '[]'::jsonb),
    'subscribers', coalesce((
      select jsonb_agg(row_to_json(s) order by s."endsOn" desc nulls first)
      from (
        select ts.id, ts.kind, ts.status, ts.price, ts.starts_on as "startsOn", ts.ends_on as "endsOn",
               ts.renewals, ts.student_id as "studentId",
               coalesce(nullif(sp.full_name, ''), sp.username, 'طالب') as "studentName",
               (ts.status = 'active' and (ts.ends_on is null or ts.ends_on >= current_date)) as "canChat"
        from public.teacher_subscriptions ts
        join public.profiles sp on sp.id = ts.student_id
        where ts.teacher_id = v_uid
      ) s
    ), '[]'::jsonb),
    'revenue', jsonb_build_object(
      'confirmed', v_total,
      'teacherShare', v_share,
      'platformShare', v_plat,
      'paidOut', v_paid,
      'due', public.teacher_due(v_uid),
      'platformPct', v_pct,
      'commissionMode', 'percent',
      'teacherPct', 100 - v_pct
    )
  );
end;
$$;

create or replace function public.wallet_summary()
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid    uuid := auth.uid();
  v_role   text;
  v_pct    numeric := 20;
  v_wallet text := '01063089918';
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;

  select coalesce(platform_commission_pct, 20),
         coalesce(nullif(btrim(platform_wallet), ''), '01063089918')
    into v_pct, v_wallet
    from public.platform_settings where id = true;
  v_pct := coalesce(v_pct, 20);
  v_wallet := coalesce(v_wallet, '01063089918');

  select role into v_role from public.profiles where id = v_uid;

  if v_role = 'manager' then
    return jsonb_build_object(
      'role', 'manager',
      'pct', v_pct,
      'wallet', v_wallet,
      'totals', jsonb_build_object(
        'confirmed', coalesce((select sum(amount) from public.payments where status = 'confirmed'), 0),
        'platform', coalesce((select sum(coalesce(platform_share, 0)) from public.payments where status = 'confirmed'), 0),
        'teachers', coalesce((select sum(coalesce(teacher_share, 0)) from public.payments where status = 'confirmed'), 0),
        'paidOut', coalesce((select sum(amount) from public.teacher_payouts), 0),
        'due', coalesce((select sum(public.teacher_due(p.id)) from public.profiles p
                          where p.role = 'teacher'), 0),
        'pendingWithdrawals', coalesce((select sum(amount) from public.teacher_withdrawals
                                         where status = 'pending'), 0),
        'pending', coalesce((select sum(amount) from public.payments where status = 'submitted'), 0),
        'pendingCount', coalesce((select count(*) from public.payments where status = 'submitted'), 0),
        'teachersCount', coalesce((select count(*) from public.profiles where role = 'teacher'), 0)
      )
    );
  end if;

  if v_role = 'teacher' then
    return jsonb_build_object(
      'role', 'teacher',
      'pct', v_pct,
      'total', coalesce((select sum(amount) from public.payments
                          where teacher_id = v_uid and status = 'confirmed'), 0),
      'platform', coalesce((select sum(coalesce(platform_share, 0)) from public.payments
                             where teacher_id = v_uid and status = 'confirmed'), 0),
      'share', coalesce((select sum(coalesce(teacher_share, 0)) from public.payments
                          where teacher_id = v_uid and status = 'confirmed'), 0),
      'paidOut', coalesce((select sum(amount) from public.teacher_payouts
                            where teacher_id = v_uid), 0),
      'due', public.teacher_due(v_uid),
      'pendingWithdrawals', coalesce((select sum(amount) from public.teacher_withdrawals
                                       where teacher_id = v_uid and status = 'pending'), 0),
      'pending', coalesce((select sum(amount) from public.payments
                            where teacher_id = v_uid and status = 'submitted'), 0),
      'students', coalesce((select count(distinct student_id) from public.teacher_subscriptions
                             where teacher_id = v_uid), 0),
      'activeSubs', coalesce((select count(*) from public.teacher_subscriptions
                               where teacher_id = v_uid and status = 'active'), 0)
    );
  end if;

  if v_role = 'student' then
    return jsonb_build_object(
      'role', 'student',
      'paid', coalesce((select sum(amount) from public.payments
                         where student_id = v_uid and status = 'confirmed'), 0),
      'pending', coalesce((select sum(amount) from public.payments
                            where student_id = v_uid and status = 'submitted'), 0),
      'rejected', coalesce((select count(*) from public.payments
                             where student_id = v_uid and status = 'rejected'), 0),
      'subs', coalesce((
        select jsonb_agg(row_to_json(x) order by x."teacherName")
        from (
          select ts.id,
                 ts.kind,
                 ts.status,
                 ts.price,
                 ts.starts_on as "startsOn",
                 ts.ends_on as "endsOn",
                 ts.renewals,
                 ts.teacher_id as "teacherId",
                 coalesce(nullif(tp.full_name, ''), tp.username, 'معلم') as "teacherName",
                 (ts.status = 'active' and (ts.ends_on is null or ts.ends_on >= current_date)) as "canChat"
          from public.teacher_subscriptions ts
          join public.profiles tp on tp.id = ts.teacher_id
          where ts.student_id = v_uid
        ) x
      ), '[]'::jsonb)
    );
  end if;

  if v_role = 'parent' then
    return jsonb_build_object(
      'role', 'parent',
      'spent', coalesce((
        select sum(pm.amount) from public.payments pm
        join public.parent_links pl on pl.student_id = pm.student_id
        where pl.parent_id = v_uid and pl.status = 'approved' and pm.status = 'confirmed'), 0),
      'pending', coalesce((
        select sum(pm.amount) from public.payments pm
        join public.parent_links pl on pl.student_id = pm.student_id
        where pl.parent_id = v_uid and pl.status = 'approved' and pm.status = 'submitted'), 0),
      'children', coalesce((
        select jsonb_agg(row_to_json(c) order by c."studentName")
        from (
          select sp.id as "studentId",
                 coalesce(nullif(sp.full_name, ''), sp.username, 'طالب') as "studentName",
                 coalesce((select sum(pm.amount) from public.payments pm
                            where pm.student_id = sp.id and pm.status = 'confirmed'), 0) as "total",
                 coalesce((select sum(pm.amount) from public.payments pm
                            where pm.student_id = sp.id and pm.status = 'submitted'), 0) as "pending",
                 coalesce((select count(*) from public.teacher_subscriptions ts
                            where ts.student_id = sp.id and ts.status = 'active'), 0) as "activeSubs"
          from public.profiles sp
          join public.parent_links pl on pl.student_id = sp.id
          where pl.parent_id = v_uid and pl.status = 'approved'
        ) c
      ), '[]'::jsonb)
    );
  end if;

  return jsonb_build_object('role', coalesce(v_role, 'other'));
end;
$$;

-- 9) سجل الحركات: يضيف طلبات السحب ------------------------------------------
create or replace function public.wallet_ledger(p_filter text default 'all')
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid    uuid := auth.uid();
  v_role   text;
  v_filter text := lower(coalesce(nullif(btrim(p_filter), ''), 'all'));
  v_out    jsonb;
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;
  if v_filter not in ('all', 'paid', 'pending', 'rejected', 'payout', 'withdrawal') then
    raise exception 'invalid_filter';
  end if;

  select role into v_role from public.profiles where id = v_uid;

  with visible_payments as (
    select pm.*
    from public.payments pm
    where case v_role
            when 'manager' then true
            when 'teacher' then pm.teacher_id = v_uid
            when 'student' then pm.student_id = v_uid
            when 'parent' then exists (
              select 1 from public.parent_links pl
              where pl.parent_id = v_uid and pl.student_id = pm.student_id and pl.status = 'approved')
            else false
          end
  ),
  events as (
    select 'payment'::text as type,
           case vp.status when 'confirmed' then 'paid' when 'rejected' then 'rejected' else 'pending' end as status,
           vp.amount,
           coalesce(vp.decided_at, vp.submitted_at) as ts,
           vp.submitted_at as submitted_at,
           vp.kind,
           vp.reference,
           vp.proof_path,
           coalesce(vp.decision_note, vp.note) as note,
           coalesce(nullif(st.full_name, ''), st.username, 'طالب') as student_name,
           coalesce(nullif(te.full_name, ''), te.username, 'معلم') as teacher_name,
           coalesce(nullif(ac.full_name, ''), ac.username) as actor_name
    from visible_payments vp
    join public.profiles st on st.id = vp.student_id
    join public.profiles te on te.id = vp.teacher_id
    left join public.profiles ac on ac.id = vp.decided_by

    union all

    select 'payout'::text, 'payout'::text, po.amount, po.created_at, po.created_at,
           null, po.reference, null, po.note, null,
           coalesce(nullif(t.full_name, ''), t.username, 'معلم'),
           coalesce(nullif(ac.full_name, ''), ac.username)
    from public.teacher_payouts po
    join public.profiles t on t.id = po.teacher_id
    left join public.profiles ac on ac.id = po.created_by
    where v_role = 'manager' or (v_role = 'teacher' and po.teacher_id = v_uid)

    union all

    select 'withdrawal'::text,
           case w.status when 'approved' then 'payout' when 'rejected' then 'rejected' else 'pending' end,
           w.amount, coalesce(w.decided_at, w.requested_at), w.requested_at,
           'withdrawal', w.wallet, null, w.note, null,
           coalesce(nullif(t.full_name, ''), t.username, 'معلم'),
           coalesce(nullif(ac.full_name, ''), ac.username)
    from public.teacher_withdrawals w
    join public.profiles t on t.id = w.teacher_id
    left join public.profiles ac on ac.id = w.decided_by
    where v_role = 'manager' or (v_role = 'teacher' and w.teacher_id = v_uid)
  )
  select coalesce(jsonb_agg(row_to_json(e) order by e.ts desc), '[]'::jsonb)
    into v_out
  from (
    select e.* from events e
    where v_filter = 'all'
       or (v_filter = 'withdrawal' and e.type = 'withdrawal')
       or (v_filter <> 'withdrawal' and e.status = v_filter)
    order by e.ts desc
    limit 200
  ) e;

  return coalesce(v_out, '[]'::jsonb);
end;
$$;

grant execute on function public.wallet_ledger(text) to authenticated;


-- 10) متجر الكورسات: الجداول ------------------------------------------------
-- نوع الدفعة بقى يقبل 'course' كمان
alter table public.payments drop constraint if exists payments_kind_chk;
alter table public.payments add constraint payments_kind_chk
  check (kind in ('content', 'session', 'course'));

create table if not exists public.courses (
  id           uuid primary key default gen_random_uuid(),
  teacher_id   uuid not null references public.profiles (id) on delete cascade,
  title        text not null,
  description  text,
  cover_path   text,
  price        numeric(10, 2) not null default 0,
  is_published boolean not null default false,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

create index if not exists courses_teacher_idx on public.courses (teacher_id, created_at desc);
create index if not exists courses_published_idx on public.courses (is_published, created_at desc);

create table if not exists public.course_lessons (
  id         uuid primary key default gen_random_uuid(),
  course_id  uuid not null references public.courses (id) on delete cascade,
  title      text not null,
  content    text,
  sort_order integer not null default 0,
  created_at timestamptz not null default now()
);

create index if not exists course_lessons_course_idx on public.course_lessons (course_id, sort_order);

create table if not exists public.course_enrollments (
  course_id  uuid not null references public.courses (id) on delete cascade,
  student_id uuid not null references public.profiles (id) on delete cascade,
  purchase_id uuid references public.payments (id) on delete set null,
  granted_at timestamptz not null default now(),
  primary key (course_id, student_id)
);

alter table public.payments add column if not exists course_id uuid;

do $$ begin
  alter table public.payments add constraint payments_course_fk
    foreign key (course_id) references public.courses (id) on delete set null;
exception when duplicate_object then null; end $$;

create index if not exists payments_course_idx on public.payments (course_id);

-- الصلاحيات ---------------------------------------------------------------
alter table public.courses enable row level security;
alter table public.course_lessons enable row level security;
alter table public.course_enrollments enable row level security;

drop policy if exists courses_select on public.courses;
create policy courses_select on public.courses for select to authenticated
  using (is_published or teacher_id = auth.uid() or public.is_manager());

drop policy if exists courses_insert on public.courses;
create policy courses_insert on public.courses for insert to authenticated
  with check (teacher_id = auth.uid() and public.is_teacher_user(auth.uid()));

drop policy if exists courses_update on public.courses;
create policy courses_update on public.courses for update to authenticated
  using (teacher_id = auth.uid() or public.is_manager());

drop policy if exists courses_delete on public.courses;
create policy courses_delete on public.courses for delete to authenticated
  using (teacher_id = auth.uid() or public.is_manager());

drop policy if exists course_lessons_select on public.course_lessons;
create policy course_lessons_select on public.course_lessons for select to authenticated
  using (
    exists (select 1 from public.courses c where c.id = course_id and c.teacher_id = auth.uid())
    or public.is_manager()
    or exists (select 1 from public.course_enrollments e
                where e.course_id = course_lessons.course_id and e.student_id = auth.uid())
  );

drop policy if exists course_lessons_write on public.course_lessons;
create policy course_lessons_write on public.course_lessons for all to authenticated
  using (exists (select 1 from public.courses c where c.id = course_id and c.teacher_id = auth.uid()))
  with check (exists (select 1 from public.courses c where c.id = course_id and c.teacher_id = auth.uid()));

drop policy if exists course_enrollments_select on public.course_enrollments;
create policy course_enrollments_select on public.course_enrollments for select to authenticated
  using (
    student_id = auth.uid()
    or public.is_manager()
    or exists (select 1 from public.courses c where c.id = course_id and c.teacher_id = auth.uid())
  );

grant select on public.courses to authenticated;
grant insert, update, delete on public.courses to authenticated;
grant select, insert, update, delete on public.course_lessons to authenticated;
grant select on public.course_enrollments to authenticated;

-- 11) إنشاء/تعديل كورس (المعلم) --------------------------------------------
create or replace function public.save_course(
  p_id uuid default null,
  p_title text default null,
  p_description text default null,
  p_price numeric default 0,
  p_published boolean default false,
  p_cover_path text default null
)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid   uuid := auth.uid();
  v_title text := nullif(btrim(coalesce(p_title, '')), '');
  v_price numeric := round(greatest(coalesce(p_price, 0), 0), 2);
  v_id    uuid;
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;
  if not exists (select 1 from public.profiles where id = v_uid and role = 'teacher') then
    raise exception 'not_a_teacher';
  end if;
  if v_title is null then
    raise exception 'title_required';
  end if;

  if p_id is null then
    insert into public.courses (teacher_id, title, description, cover_path, price, is_published)
    values (v_uid, v_title, nullif(btrim(coalesce(p_description, '')), ''),
            nullif(btrim(coalesce(p_cover_path, '')), ''), v_price, coalesce(p_published, false))
    returning id into v_id;
    return v_id;
  end if;

  update public.courses
     set title = v_title,
         description = nullif(btrim(coalesce(p_description, '')), ''),
         cover_path = nullif(btrim(coalesce(p_cover_path, '')), ''),
         price = v_price,
         is_published = coalesce(p_published, is_published),
         updated_at = now()
   where id = p_id and teacher_id = v_uid
   returning id into v_id;

  if v_id is null then
    raise exception 'course_not_found';
  end if;

  return v_id;
end;
$$;

grant execute on function public.save_course(uuid, text, text, numeric, boolean, text) to authenticated;

create or replace function public.delete_course(p_id uuid)
returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if not exists (select 1 from public.courses where id = p_id and teacher_id = auth.uid()) then
    raise exception 'course_not_found';
  end if;
  delete from public.courses where id = p_id and teacher_id = auth.uid();
  return 'deleted';
end;
$$;

grant execute on function public.delete_course(uuid) to authenticated;

-- 12) دروس الكورس -----------------------------------------------------------
create or replace function public.save_course_lesson(
  p_id uuid default null,
  p_course uuid default null,
  p_title text default null,
  p_content text default null,
  p_order integer default 0
)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_title text := nullif(btrim(coalesce(p_title, '')), '');
  v_id    uuid;
begin
  if v_title is null then
    raise exception 'title_required';
  end if;

  if p_id is null then
    if not exists (select 1 from public.courses where id = p_course and teacher_id = auth.uid()) then
      raise exception 'course_not_found';
    end if;
    insert into public.course_lessons (course_id, title, content, sort_order)
    values (p_course, v_title, nullif(btrim(coalesce(p_content, '')), ''), coalesce(p_order, 0))
    returning id into v_id;
    return v_id;
  end if;

  update public.course_lessons l
     set title = v_title,
         content = nullif(btrim(coalesce(p_content, '')), ''),
         sort_order = coalesce(p_order, l.sort_order)
   where l.id = p_id
     and exists (select 1 from public.courses c where c.id = l.course_id and c.teacher_id = auth.uid())
   returning l.id into v_id;

  if v_id is null then
    raise exception 'lesson_not_found';
  end if;
  return v_id;
end;
$$;

grant execute on function public.save_course_lesson(uuid, uuid, text, text, integer) to authenticated;

create or replace function public.delete_course_lesson(p_id uuid)
returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  delete from public.course_lessons l
   where l.id = p_id
     and exists (select 1 from public.courses c where c.id = l.course_id and c.teacher_id = auth.uid());
  return 'deleted';
end;
$$;

grant execute on function public.delete_course_lesson(uuid) to authenticated;

-- 13) كورسات المعلم + مبيعاته ----------------------------------------------
create or replace function public.teacher_courses()
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;

  return coalesce((
    select jsonb_agg(row_to_json(x) order by x."createdAt" desc)
    from (
      select c.id, c.title, coalesce(c.description, '') as description,
             coalesce(c.cover_path, '') as "coverPath",
             c.price, c.is_published as "isPublished",
             c.created_at as "createdAt",
             (select count(*) from public.course_lessons l where l.course_id = c.id) as "lessonsCount",
             (select count(*) from public.course_enrollments e where e.course_id = c.id) as "students",
             coalesce((select sum(pm.amount) from public.payments pm
                        where pm.course_id = c.id and pm.status = 'confirmed'), 0) as "sales",
             coalesce((select sum(coalesce(pm.teacher_share, 0)) from public.payments pm
                        where pm.course_id = c.id and pm.status = 'confirmed'), 0) as "earnings",
             coalesce((select count(*) from public.payments pm
                        where pm.course_id = c.id and pm.status = 'submitted'), 0) as "pendingPurchases"
      from public.courses c
      where c.teacher_id = v_uid
    ) x
  ), '[]'::jsonb);
end;
$$;

grant execute on function public.teacher_courses() to authenticated;

-- 14) المتجر: الكورسات المنشورة --------------------------------------------
create or replace function public.store_courses()
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
begin
  return coalesce((
    select jsonb_agg(row_to_json(x) order by x."createdAt" desc)
    from (
      select c.id, c.title, coalesce(c.description, '') as description,
             coalesce(c.cover_path, '') as "coverPath",
             c.price,
             c.teacher_id as "teacherId",
             coalesce(nullif(t.full_name, ''), t.username, 'معلم') as "teacherName",
             coalesce(t.specialization, '') as "specialization",
             (select count(*) from public.course_lessons l where l.course_id = c.id) as "lessonsCount",
             (select count(*) from public.course_enrollments e where e.course_id = c.id) as "students",
             exists (select 1 from public.course_enrollments e
                      where e.course_id = c.id and e.student_id = v_uid) as enrolled,
             c.created_at as "createdAt"
      from public.courses c
      join public.profiles t on t.id = c.teacher_id
      where c.is_published
    ) x
  ), '[]'::jsonb);
end;
$$;

grant execute on function public.store_courses() to authenticated;

-- 15) تفاصيل كورس (الدروس تظهر للمشتري/المعلم/المدير بس) --------------------
create or replace function public.course_details(p_course uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid      uuid := auth.uid();
  v_course   public.courses;
  v_owner    boolean;
  v_enrolled boolean;
  v_full     boolean;
  v_lessons  jsonb;
begin
  select * into v_course from public.courses where id = p_course;
  if v_course.id is null then
    raise exception 'course_not_found';
  end if;

  v_owner := v_course.teacher_id = v_uid;
  v_enrolled := exists (select 1 from public.course_enrollments e
                         where e.course_id = p_course and e.student_id = v_uid);
  v_full := v_owner or v_enrolled or public.is_manager();

  if not v_full and not v_course.is_published then
    raise exception 'course_not_found';
  end if;

  select coalesce(jsonb_agg(row_to_json(l) order by l."sortOrder"), '[]'::jsonb)
    into v_lessons
  from (
    select cl.id, cl.title,
           case when v_full then coalesce(cl.content, '') else null end as content,
           cl.sort_order as "sortOrder"
    from public.course_lessons cl
    where cl.course_id = p_course
  ) l;

  return jsonb_build_object(
    'id', v_course.id,
    'title', v_course.title,
    'description', coalesce(v_course.description, ''),
    'coverPath', coalesce(v_course.cover_path, ''),
    'price', v_course.price,
    'isPublished', v_course.is_published,
    'teacherId', v_course.teacher_id,
    'teacherName', (select coalesce(nullif(full_name, ''), username, 'معلم')
                      from public.profiles where id = v_course.teacher_id),
    'lessons', v_lessons,
    'enrolled', v_enrolled,
    'isOwner', v_owner,
    'locked', not v_full,
    'myPurchase', (
      select jsonb_build_object('id', pm.id, 'status', pm.status, 'amount', pm.amount,
                                'submittedAt', pm.submitted_at, 'note', pm.decision_note)
      from public.payments pm
      where pm.course_id = p_course and pm.student_id = v_uid
      order by pm.submitted_at desc
      limit 1)
  );
end;
$$;

grant execute on function public.course_details(uuid) to authenticated;

-- 16) شراء كورس (مجاني = فتح فوري، مدفوع = دفع يدوي للمراجعة) ----------------
create or replace function public.buy_course(
  p_course uuid,
  p_reference text default null,
  p_proof_path text default null,
  p_note text default null
)
returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid    uuid := auth.uid();
  v_course public.courses;
  v_name   text;
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;

  select * into v_course from public.courses where id = p_course;
  if v_course.id is null or not v_course.is_published then
    raise exception 'course_not_found';
  end if;

  if not exists (select 1 from public.profiles where id = v_uid and role = 'student') then
    raise exception 'not_a_student';
  end if;

  if exists (select 1 from public.course_enrollments e
              where e.course_id = p_course and e.student_id = v_uid) then
    raise exception 'already_enrolled';
  end if;

  select coalesce(nullif(full_name, ''), username, 'طالب') into v_name
    from public.profiles where id = v_uid;

  if coalesce(v_course.price, 0) <= 0 then
    insert into public.course_enrollments (course_id, student_id)
    values (p_course, v_uid)
    on conflict do nothing;

    insert into public.notifications (recipient_id, sender_id, title, body, kind)
    values (v_course.teacher_id, v_uid, 'طالب فتح كورسك',
            v_name || ' فتح كورس «' || v_course.title || '» (مجاني).', 'course');

    return 'enrolled';
  end if;

  if nullif(btrim(coalesce(p_proof_path, '')), '') is null then
    raise exception 'proof_required';
  end if;

  insert into public.payments (teacher_id, student_id, kind, amount, reference, proof_path,
                               note, status, period_days, course_id)
  values (v_course.teacher_id, v_uid, 'course', v_course.price,
          nullif(btrim(coalesce(p_reference, '')), ''), p_proof_path,
          nullif(btrim(coalesce(p_note, '')), ''), 'submitted', 0, p_course);

  insert into public.notifications (recipient_id, sender_id, title, body, kind)
  select p.id, v_uid, 'طلب شراء كورس',
         v_name || ' اشترى كورس «' || v_course.title || '» بمبلغ ' || v_course.price || ' جنيه.', 'course'
    from public.profiles p where p.role = 'manager';

  return 'submitted';
end;
$$;

grant execute on function public.buy_course(uuid, text, text, text) to authenticated;

-- 17) لوحة كورسات المدير ----------------------------------------------------
create or replace function public.manager_courses_board()
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if not public.is_manager() then
    raise exception 'not_allowed';
  end if;

  return jsonb_build_object(
    'courses', coalesce((
      select jsonb_agg(row_to_json(x) order by x."createdAt" desc)
      from (
        select c.id, c.title, c.price, c.is_published as "isPublished",
               c.created_at as "createdAt",
               coalesce(nullif(t.full_name, ''), t.username, 'معلم') as "teacherName",
               (select count(*) from public.course_lessons l where l.course_id = c.id) as "lessonsCount",
               (select count(*) from public.course_enrollments e where e.course_id = c.id) as "students",
               coalesce((select sum(pm.amount) from public.payments pm
                          where pm.course_id = c.id and pm.status = 'confirmed'), 0) as "sales",
               coalesce((select sum(coalesce(pm.platform_share, 0)) from public.payments pm
                          where pm.course_id = c.id and pm.status = 'confirmed'), 0) as "platformShare"
        from public.courses c
        join public.profiles t on t.id = c.teacher_id
      ) x
    ), '[]'::jsonb),
    'pending', coalesce((
      select jsonb_agg(row_to_json(y) order by y."submittedAt")
      from (
        select pm.id, pm.amount, pm.reference, pm.proof_path as "proofPath", pm.note,
               pm.submitted_at as "submittedAt",
               pm.course_id as "courseId",
               coalesce(c.title, 'كورس') as "courseTitle",
               coalesce(nullif(st.full_name, ''), st.username, 'طالب') as "studentName",
               coalesce(nullif(te.full_name, ''), te.username, 'معلم') as "teacherName"
        from public.payments pm
        left join public.courses c on c.id = pm.course_id
        join public.profiles st on st.id = pm.student_id
        join public.profiles te on te.id = pm.teacher_id
        where pm.kind = 'course' and pm.status = 'submitted'
      ) y
    ), '[]'::jsonb)
  );
end;
$$;

grant execute on function public.manager_courses_board() to authenticated;

-- إرجاع الإعداد الافتراضي بعد ما خلصنا
set check_function_bodies = on;

-- 18) تأكيد الدفع: بيفتح الكورس كمان (نفس تأكيد المدير) ----------------------
create or replace function public.confirm_payment(p_payment uuid, p_approve boolean default true, p_note text default null)
returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_pay    public.payments;
  v_days   integer;
  v_pct    numeric;
  v_plat   numeric;
  v_teach  numeric;
  v_label  text;
  v_teacher uuid;
  v_class  text;
  v_minutes integer;
  v_start  timestamptz;
  v_end    timestamptz;
  v_credit numeric := 0;
begin
  if auth.uid() is null then
    raise exception 'not_authenticated';
  end if;

  -- الفلوس بتتحصّل على محفظة المنصة، فالتأكيد للمدير بس
  if not public.is_manager() then
    raise exception 'manager_only';
  end if;

  select * into v_pay from public.payments where id = p_payment;
  if v_pay.id is null then
    raise exception 'payment_not_found';
  end if;
  if v_pay.status = 'confirmed' then
    raise exception 'already_confirmed';
  end if;

  v_days := coalesce(nullif(v_pay.period_days, 0), 30);
  v_label := case when v_pay.kind = 'content' then 'المحتوى' else 'الحصة' end;
  v_teacher := v_pay.teacher_id;
  select coalesce(name, '') into v_class from public.classes where teacher_id = v_teacher limit 1;

  -- كورس: التأكيد بيفتح الكورس للطالب بدل ما يفتح اشتراك
  if v_pay.kind = 'course' then
    if v_pay.course_id is null then
      raise exception 'course_not_found';
    end if;

    if coalesce(p_approve, true) then
      select coalesce(platform_commission_pct, 20) into v_pct
        from public.platform_settings where id = true;
      v_pct := coalesce(v_pct, 20);
      v_plat := round(v_pay.amount * v_pct / 100, 2);
      v_teach := v_pay.amount - v_plat;

      update public.payments
         set status = 'confirmed',
             decided_at = now(),
             decided_by = auth.uid(),
             decision_note = nullif(btrim(coalesce(p_note, '')), ''),
             platform_pct = v_pct,
             platform_share = v_plat,
             teacher_share = v_teach
       where id = p_payment;

      insert into public.course_enrollments (course_id, student_id, purchase_id)
      values (v_pay.course_id, v_pay.student_id, p_payment)
      on conflict (course_id, student_id) do update set purchase_id = excluded.purchase_id;

      insert into public.notifications (recipient_id, sender_id, title, body, kind)
      values (v_pay.student_id, auth.uid(), 'تم تأكيد شراء الكورس',
              'الكورس اتفتح لك — تقدر تشوف دروسه من المتجر.', 'course');

      insert into public.notifications (recipient_id, sender_id, title, body, kind)
      values (v_pay.teacher_id, auth.uid(), 'اتبيع كورس',
              'طالب اشترى كورس بمبلغ ' || v_pay.amount || ' جنيه. نصيبك ' || v_teach || ' جنيه.', 'course');

      return 'confirmed';
    end if;

    update public.payments
       set status = 'rejected', decided_at = now(), decided_by = auth.uid(),
           decision_note = nullif(btrim(coalesce(p_note, '')), '')
     where id = p_payment;

    insert into public.notifications (recipient_id, sender_id, title, body, kind)
    values (v_pay.student_id, auth.uid(), 'شراء الكورس اترفض',
            'الدفعة اترفضت.' || coalesce(' السبب: ' || nullif(btrim(p_note), ''), ''), 'course');

    return 'rejected';
  end if;

  if coalesce(p_approve, true) then
    -- النسبة وقت الدفع بس هي اللي بتتحسب
    select coalesce(platform_commission_pct, 20) into v_pct
      from public.platform_settings where id = true;
    v_pct := coalesce(v_pct, 20);
    v_plat := round(v_pay.amount * v_pct / 100, 2);
    v_teach := v_pay.amount - v_plat;

    update public.payments
       set status = 'confirmed',
           decided_at = now(),
           decided_by = auth.uid(),
           decision_note = nullif(btrim(coalesce(p_note, '')), ''),
           platform_pct = v_pct,
           platform_share = v_plat,
           teacher_share = v_teach
     where id = p_payment;

    -- الحصة: المدة والبداية اللي المعلم حددها وقت الموافقة
    if v_pay.kind = 'session' then
      select coalesce(nullif(sr.duration_minutes, 0), 60), coalesce(sr.starts_at, now())
        into v_minutes, v_start
        from public.subscription_requests sr where sr.id = v_pay.request_id;
      v_minutes := coalesce(v_minutes, 60);
      v_start := coalesce(v_start, now());
      v_end := v_start + make_interval(mins => v_minutes);
    end if;

    insert into public.teacher_subscriptions
      (teacher_id, student_id, kind, status, price, starts_on, ends_on,
       duration_minutes, starts_at, ends_at, last_payment_id, renewals)
    values
      (v_pay.teacher_id, v_pay.student_id, v_pay.kind, 'active', v_pay.amount,
       current_date,
       case when v_pay.kind = 'session' then (v_end)::date else current_date + v_days end,
       v_minutes, v_start, v_end, p_payment, 0)
    on conflict (teacher_id, student_id, kind) do update
       set status           = 'active',
           price            = excluded.price,
           starts_on        = least(public.teacher_subscriptions.starts_on, current_date),
           ends_on          = case when v_pay.kind = 'session' then (v_end)::date
                                   else greatest(coalesce(public.teacher_subscriptions.ends_on, current_date), current_date) + v_days end,
           duration_minutes = v_minutes,
           starts_at        = v_start,
           ends_at          = v_end,
           last_payment_id  = excluded.last_payment_id,
           renewals         = public.teacher_subscriptions.renewals + 1,
           updated_at       = now();

    update public.subscription_requests set status = 'active' where id = v_pay.request_id;

    select coalesce(credit_used, 0) into v_credit from public.subscription_requests where id = v_pay.request_id;
    v_credit := least(coalesce(v_credit, 0), greatest(public.student_credit_balance(v_pay.student_id), 0));
    if v_credit > 0 then
      insert into public.student_credit_ledger (student_id, delta, reason, ref)
      values (v_pay.student_id, -v_credit, 'used_on_request', v_pay.request_id);
    end if;

    insert into public.notifications (recipient_id, sender_id, title, body, kind)
    values (v_pay.student_id, auth.uid(), 'تم تأكيد الدفع',
            'اشتراك ' || v_label || ' اتفعّل — الشات مع المعلم بقى متاح.', 'payment');

    insert into public.notifications (recipient_id, sender_id, title, body, kind)
    values (v_pay.teacher_id, auth.uid(), 'دفعة طالب اتأكدت',
            'دفعة بمبلغ ' || v_pay.amount || ' جنيه اتأكدت. نصيبك ' || v_teach ||
            ' جنيه ونصيب المنصة ' || v_plat || ' جنيه.', 'payment');

    return 'confirmed';
  end if;

  update public.payments
     set status = 'rejected', decided_at = now(), decided_by = auth.uid(),
         decision_note = nullif(btrim(coalesce(p_note, '')), '')
   where id = p_payment;

  insert into public.notifications (recipient_id, sender_id, title, body, kind)
  values (v_pay.student_id, auth.uid(), 'الدفعة اترفضت',
          'الدفعة اترفضت.' || coalesce(' السبب: ' || nullif(btrim(p_note), ''), ''), 'payment');

  return 'rejected';
end;
$$;

grant execute on function public.confirm_payment(uuid, boolean, text) to authenticated;

-- 19) الحصص: مدة يحددها المعلم + إلغاء + رصيد دائن --------------------------
alter table public.teacher_subscriptions add column if not exists duration_minutes integer;
alter table public.teacher_subscriptions add column if not exists starts_at timestamptz;
alter table public.teacher_subscriptions add column if not exists ends_at timestamptz;

alter table public.subscription_requests add column if not exists duration_minutes integer;
alter table public.subscription_requests add column if not exists starts_at timestamptz;
alter table public.subscription_requests add column if not exists credit_used numeric(10, 2) not null default 0;

create table if not exists public.student_credit_ledger (
  id         uuid primary key default gen_random_uuid(),
  student_id uuid not null references public.profiles (id) on delete cascade,
  delta      numeric(10, 2) not null,
  reason     text not null default 'credit',
  ref        uuid,
  created_at timestamptz not null default now()
);

create index if not exists student_credit_student_idx
  on public.student_credit_ledger (student_id, created_at desc);

alter table public.student_credit_ledger enable row level security;

drop policy if exists student_credit_select on public.student_credit_ledger;
create policy student_credit_select on public.student_credit_ledger for select to authenticated
  using (student_id = auth.uid() or public.is_manager());

grant select on public.student_credit_ledger to authenticated;

create or replace function public.student_credit_balance(p_student uuid)
returns numeric
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select coalesce(sum(delta), 0) from public.student_credit_ledger where student_id = p_student;
$$;

grant execute on function public.student_credit_balance(uuid) to authenticated;

-- الحصة سارية لو الاشتراك نشط ولحد دلوقتي جوه المدة
create or replace function public.subscription_live(p_sub public.teacher_subscriptions)
returns boolean
language sql
stable
as $$
  select p_sub.status = 'active'
     and case
           when p_sub.ends_at is not null then now() < p_sub.ends_at
           when p_sub.ends_on is not null then p_sub.ends_on >= current_date
           else true
         end;
$$;

-- 20) الطالب يشوف رصيده الدائن وسجل الحصص -----------------------------------
create or replace function public.my_credits()
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;

  return jsonb_build_object(
    'balance', public.student_credit_balance(v_uid),
    'entries', coalesce((
      select jsonb_agg(row_to_json(x) order by x."createdAt" desc)
      from (
        select id, delta, reason, ref, created_at as "createdAt"
        from public.student_credit_ledger
        where student_id = v_uid
        limit 40
      ) x
    ), '[]'::jsonb)
  );
end;
$$;

grant execute on function public.my_credits() to authenticated;

-- 21) موافقة المعلم على طلب: بيحدد مدة الحصة وبدايتها ------------------------
-- النسخة القديمة (٣ بارامترات) بتتشال عشان النداء بـ ٣ بارامترات يبقى unambiguous
drop function if exists public.decide_subscription_request(uuid, boolean, text);

create or replace function public.decide_subscription_request(
  p_request uuid,
  p_approve boolean default true,
  p_note text default null,
  p_duration_minutes integer default null,
  p_starts_at timestamptz default null
)
returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_req     public.subscription_requests;
  v_label   text;
  v_days    integer;
  v_minutes integer;
  v_start   timestamptz;
  v_end     timestamptz;
  v_credit  numeric := 0;
begin
  if auth.uid() is null then
    raise exception 'not_authenticated';
  end if;

  select * into v_req from public.subscription_requests where id = p_request;
  if v_req.id is null then
    raise exception 'request_not_found';
  end if;

  if not (v_req.teacher_id = auth.uid() or public.is_manager()) then
    raise exception 'not_your_request';
  end if;

  v_label := case when v_req.kind = 'content' then 'المحتوى' else 'الحصة' end;
  v_days  := coalesce(nullif(v_req.days, 0), 30);

  if v_req.kind = 'session' then
    v_minutes := coalesce(nullif(p_duration_minutes, 0), nullif(v_req.duration_minutes, 0), 60);
    v_start   := coalesce(p_starts_at, v_req.starts_at, now());
    v_end     := v_start + make_interval(mins => v_minutes);
  end if;

  if coalesce(p_approve, true) then
    v_credit := least(coalesce(v_req.credit_used, 0), greatest(public.student_credit_balance(v_req.student_id), 0));

    if coalesce(v_req.price, 0) <= 0 then
      -- مجاني: الاشتراك بيفتح على طول بعد الموافقة
      insert into public.teacher_subscriptions
        (teacher_id, student_id, kind, status, price, starts_on, ends_on, duration_minutes, starts_at, ends_at, renewals)
      values (v_req.teacher_id, v_req.student_id, v_req.kind, 'active', 0, current_date,
              case when v_req.kind = 'session' then (v_end)::date else current_date + v_days end,
              v_minutes, v_start, v_end, 0)
      on conflict (teacher_id, student_id, kind) do update
         set status           = 'active',
             price            = 0,
             starts_on        = least(public.teacher_subscriptions.starts_on, current_date),
             ends_on          = case when v_req.kind = 'session' then (v_end)::date
                                     else greatest(coalesce(public.teacher_subscriptions.ends_on, current_date), current_date) + v_days end,
             duration_minutes = v_minutes,
             starts_at        = v_start,
             ends_at          = v_end,
             renewals         = public.teacher_subscriptions.renewals + 1,
             updated_at       = now();

      if v_credit > 0 then
        insert into public.student_credit_ledger (student_id, delta, reason, ref)
        values (v_req.student_id, -v_credit, 'used_on_request', p_request);
      end if;

      update public.subscription_requests
         set status = 'active', decided_at = now(), decided_by = auth.uid(),
             note = coalesce(p_note, note), duration_minutes = v_minutes, starts_at = v_start
       where id = p_request;

      insert into public.notifications (recipient_id, sender_id, title, body, kind)
      values (v_req.student_id, auth.uid(), 'تم قبول اشتراكك',
              'اشتراك ' || v_label || ' اتفتح' ||
              case when v_req.kind = 'session' then ' من ' || to_char(v_start, 'YYYY-MM-DD HH24:MI') || ' لمدة ' || v_minutes || ' دقيقة.'
                   else ' لمدة ' || v_days || ' يوم.' end, 'subscription');

      return 'active';
    end if;

    update public.subscription_requests
       set status = 'approved', decided_at = now(), decided_by = auth.uid(),
           note = coalesce(p_note, note), duration_minutes = v_minutes, starts_at = v_start
     where id = p_request;

    insert into public.notifications (recipient_id, sender_id, title, body, kind)
    values (v_req.student_id, auth.uid(), 'تم قبول طلب الاشتراك',
            'حوّل ' || v_req.price || ' جنيه فودافون كاش وابعت صورة التحويل عشان يتفعّل اشتراك ' || v_label || '.', 'subscription');

    return 'approved';
  end if;

  update public.subscription_requests
     set status = 'rejected', decided_at = now(), decided_by = auth.uid(), note = coalesce(p_note, note)
   where id = p_request;

  insert into public.notifications (recipient_id, sender_id, title, body, kind)
  values (v_req.student_id, auth.uid(), 'طلب الاشتراك اترفض',
          'طلب اشتراك ' || v_label || ' اترفض.', 'subscription');

  return 'rejected';
end;
$$;

grant execute on function public.decide_subscription_request(uuid, boolean, text, integer, timestamptz) to authenticated;

-- 22) إلغاء حصة (المعلم أو المدير) ------------------------------------------
create or replace function public.cancel_session(p_sub uuid)
returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_sub    public.teacher_subscriptions;
  v_before boolean;
  v_refund numeric;
begin
  select * into v_sub from public.teacher_subscriptions where id = p_sub;
  if v_sub.id is null then
    raise exception 'subscription_not_found';
  end if;
  if v_sub.kind <> 'session' then
    raise exception 'not_a_session';
  end if;
  if not (v_sub.teacher_id = auth.uid() or public.is_manager()) then
    raise exception 'not_your_session';
  end if;
  if v_sub.status = 'cancelled' then
    raise exception 'already_cancelled';
  end if;

  v_before := v_sub.starts_at is null or now() < v_sub.starts_at;

  update public.teacher_subscriptions
     set status = 'cancelled', updated_at = now()
   where id = p_sub;

  if v_before and coalesce(v_sub.price, 0) > 0 then
    v_refund := v_sub.price;
    insert into public.student_credit_ledger (student_id, delta, reason, ref)
    values (v_sub.student_id, v_refund, 'session_cancelled', p_sub);

    insert into public.notifications (recipient_id, sender_id, title, body, kind)
    values (v_sub.student_id, auth.uid(), 'الحصة اتلغت',
            'المعلم لغى الحصة قبل ما تبدأ، ورجع لك ' || v_refund || ' جنيه رصيد تقدر تستخدمه في طلب تاني.', 'session');
  else
    insert into public.notifications (recipient_id, sender_id, title, body, kind)
    values (v_sub.student_id, auth.uid(), 'الحصة اتلغت',
            'المعلم لغى الحصة بعد ما بدأت، فمفيش رجوع للمبلغ.', 'session');
  end if;

  return 'cancelled';
end;
$$;

grant execute on function public.cancel_session(uuid) to authenticated;

-- إرجاع الإعداد الافتراضي بعد ما خلصنا
set check_function_bodies = on;

-- 23) طلب الاشتراك: بيخصم الرصيد الدائن من السعر ----------------------------
create or replace function public.request_subscription(p_teacher uuid, p_kind text default 'content', p_note text default null)
returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid   uuid := auth.uid();
  v_role  public.user_role;
  v_name  text;
  v_tp    public.teacher_profiles;
  v_price numeric := 0;
  v_days  integer := 30;
  v_kind  text := coalesce(nullif(p_kind, ''), 'content');
  v_credit numeric := 0;
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;

  select role, coalesce(nullif(full_name, ''), username) into v_role, v_name
    from public.profiles where id = v_uid;

  if v_role is distinct from 'student' then
    raise exception 'not_a_student';
  end if;

  if v_kind not in ('content', 'session') then
    raise exception 'invalid_kind';
  end if;

  if not exists (
    select 1 from public.profiles p where p.id = p_teacher and p.role = 'teacher' and p.status = 'active'
  ) then
    raise exception 'teacher_not_found';
  end if;

  select * into v_tp from public.teacher_profiles where teacher_id = p_teacher;
  if v_kind = 'content' then
    v_price := coalesce(v_tp.content_price, 0);
    v_days  := coalesce(v_tp.content_days, 30);
  else
    v_price := coalesce(v_tp.session_price, 0);
    v_days  := 1;
  end if;

  -- الاشتراك الساري بيمنع طلب نفس النوع بس (المحتوى والحصة حاجتين مستقلتين)
  if exists (
    select 1 from public.teacher_subscriptions s
    where s.teacher_id = p_teacher and s.student_id = v_uid
      and s.kind = v_kind
      and s.status = 'active' and (s.ends_on is null or s.ends_on >= current_date)
  ) then
    raise exception 'already_subscribed';
  end if;

  -- الرصيد الدائن بيتخصم من سعر الطلب الجديد
  v_credit := least(greatest(public.student_credit_balance(v_uid), 0), v_price);
  v_price := v_price - v_credit;

  insert into public.subscription_requests (teacher_id, student_id, kind, price, days, status, note, credit_used)
  values (p_teacher, v_uid, v_kind, v_price, v_days, 'pending', nullif(btrim(coalesce(p_note, '')), ''), v_credit)
  on conflict (teacher_id, student_id, kind) do update
     set price      = excluded.price,
         days       = excluded.days,
         credit_used = excluded.credit_used,
         status     = 'pending',
         note       = excluded.note,
         created_at = now(),
         decided_at = null,
         decided_by = null;

  insert into public.notifications (recipient_id, sender_id, title, body, kind)
  values (p_teacher, v_uid, 'طلب اشتراك جديد',
          coalesce(v_name, 'طالب') || ' طلب اشتراك ' ||
          case when v_kind = 'content' then 'المحتوى' else 'الحصة' end, 'subscription');

  return 'pending';
end;
$$;

grant execute on function public.request_subscription(uuid, text, text) to authenticated;

-- إرجاع الإعداد الافتراضي بعد ما خلصنا
set check_function_bodies = on;

-- 24) إلغاء اشتراك طالب (المعلم صاحبه أو المدير) -----------------------------
create table if not exists public.subscription_cancellations (
  id           uuid primary key default gen_random_uuid(),
  subscription_id uuid references public.teacher_subscriptions (id) on delete set null,
  teacher_id   uuid not null references public.profiles (id) on delete cascade,
  student_id   uuid not null references public.profiles (id) on delete cascade,
  kind         text,
  reason       text,
  cancelled_by uuid references public.profiles (id) on delete set null,
  created_at   timestamptz not null default now()
);

create index if not exists sub_cancel_teacher_idx
  on public.subscription_cancellations (teacher_id, created_at desc);

alter table public.subscription_cancellations enable row level security;

drop policy if exists sub_cancel_select on public.subscription_cancellations;
create policy sub_cancel_select on public.subscription_cancellations for select to authenticated
  using (teacher_id = auth.uid() or student_id = auth.uid() or public.is_manager());

grant select on public.subscription_cancellations to authenticated;

create or replace function public.cancel_subscription(p_sub uuid, p_reason text default null)
returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_sub    public.teacher_subscriptions;
  v_before boolean;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
begin
  if auth.uid() is null then
    raise exception 'not_authenticated';
  end if;

  select * into v_sub from public.teacher_subscriptions where id = p_sub;
  if v_sub.id is null then
    raise exception 'subscription_not_found';
  end if;

  -- المعلم صاحب الاشتراك بس (أو المدير)
  if not (v_sub.teacher_id = auth.uid() or public.is_manager()) then
    raise exception 'not_your_subscription';
  end if;

  if v_sub.status = 'cancelled' then
    raise exception 'already_cancelled';
  end if;

  v_before := case
                when v_sub.starts_at is not null then now() < v_sub.starts_at
                else true
              end;

  update public.teacher_subscriptions
     set status = 'cancelled', updated_at = now()
   where id = p_sub;

  insert into public.subscription_cancellations
    (subscription_id, teacher_id, student_id, kind, reason, cancelled_by)
  values (p_sub, v_sub.teacher_id, v_sub.student_id, v_sub.kind, v_reason, auth.uid());

  -- حصة مدفوعة اتلغت قبل ما تبدأ: المبلغ يرجع رصيد للطالب
  if v_sub.kind = 'session' and v_before and coalesce(v_sub.price, 0) > 0 then
    insert into public.student_credit_ledger (student_id, delta, reason, ref)
    values (v_sub.student_id, v_sub.price, 'session_cancelled', p_sub);

    insert into public.notifications (recipient_id, sender_id, title, body, kind)
    values (v_sub.student_id, auth.uid(), 'الحصة اتلغت',
            'المعلم لغى الحصة قبل ما تبدأ، ورجع لك ' || v_sub.price || ' جنيه رصيد تستخدمه في طلب تاني.' ||
            coalesce(' السبب: ' || v_reason, ''), 'session');
  else
    insert into public.notifications (recipient_id, sender_id, title, body, kind)
    values (v_sub.student_id, auth.uid(), 'الاشتراك اتلغى',
            'المعلم لغى ' || case when v_sub.kind = 'content' then 'اشتراك المحتوى' else 'الحصة' end ||
            '، والوصول والشات اتقفلوا.' || coalesce(' السبب: ' || v_reason, ''), 'subscription');
  end if;

  return 'cancelled';
end;
$$;

grant execute on function public.cancel_subscription(uuid, text) to authenticated;

-- 25) سجل الحركات: يضيف إلغاء الاشتراكات --------------------------------
create or replace function public.wallet_ledger(p_filter text default 'all')
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid    uuid := auth.uid();
  v_role   text;
  v_filter text := lower(coalesce(nullif(btrim(p_filter), ''), 'all'));
  v_out    jsonb;
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;
  if v_filter not in ('all', 'paid', 'pending', 'rejected', 'payout', 'withdrawal', 'cancelled') then
    raise exception 'invalid_filter';
  end if;

  select role into v_role from public.profiles where id = v_uid;

  with visible_payments as (
    select pm.*
    from public.payments pm
    where case v_role
            when 'manager' then true
            when 'teacher' then pm.teacher_id = v_uid
            when 'student' then pm.student_id = v_uid
            when 'parent' then exists (
              select 1 from public.parent_links pl
              where pl.parent_id = v_uid and pl.student_id = pm.student_id and pl.status = 'approved')
            else false
          end
  ),
  events as (
    select 'payment'::text as type,
           case vp.status when 'confirmed' then 'paid' when 'rejected' then 'rejected' else 'pending' end as status,
           vp.amount, coalesce(vp.decided_at, vp.submitted_at) as ts, vp.submitted_at as submitted_at,
           vp.kind, vp.reference, vp.proof_path,
           coalesce(vp.decision_note, vp.note) as note,
           coalesce(nullif(st.full_name, ''), st.username, 'طالب') as student_name,
           coalesce(nullif(te.full_name, ''), te.username, 'معلم') as teacher_name,
           coalesce(nullif(ac.full_name, ''), ac.username) as actor_name
    from visible_payments vp
    join public.profiles st on st.id = vp.student_id
    join public.profiles te on te.id = vp.teacher_id
    left join public.profiles ac on ac.id = vp.decided_by

    union all

    select 'payout'::text, 'payout'::text, po.amount, po.created_at, po.created_at,
           null, po.reference, null, po.note, null,
           coalesce(nullif(t.full_name, ''), t.username, 'معلم'),
           coalesce(nullif(ac.full_name, ''), ac.username)
    from public.teacher_payouts po
    join public.profiles t on t.id = po.teacher_id
    left join public.profiles ac on ac.id = po.created_by
    where v_role = 'manager' or (v_role = 'teacher' and po.teacher_id = v_uid)

    union all

    select 'withdrawal'::text,
           case w.status when 'approved' then 'payout' when 'rejected' then 'rejected' else 'pending' end,
           w.amount, coalesce(w.decided_at, w.requested_at), w.requested_at,
           'withdrawal', w.wallet, null, w.note, null,
           coalesce(nullif(t.full_name, ''), t.username, 'معلم'),
           coalesce(nullif(ac.full_name, ''), ac.username)
    from public.teacher_withdrawals w
    join public.profiles t on t.id = w.teacher_id
    left join public.profiles ac on ac.id = w.decided_by
    where v_role = 'manager' or (v_role = 'teacher' and w.teacher_id = v_uid)

    union all

    select 'cancel'::text, 'cancelled'::text, coalesce(ts2.price, 0), sc.created_at, sc.created_at,
           coalesce(sc.kind, ts2.kind), null, null,
           sc.reason,
           coalesce(nullif(st.full_name, ''), st.username, 'طالب'),
           coalesce(nullif(t.full_name, ''), t.username, 'معلم'),
           coalesce(nullif(ac.full_name, ''), ac.username)
    from public.subscription_cancellations sc
    left join public.teacher_subscriptions ts2 on ts2.id = sc.subscription_id
    join public.profiles st on st.id = sc.student_id
    join public.profiles t on t.id = sc.teacher_id
    left join public.profiles ac on ac.id = sc.cancelled_by
    where v_role = 'manager' or sc.teacher_id = v_uid or sc.student_id = v_uid
  )
  select coalesce(jsonb_agg(row_to_json(e) order by e.ts desc), '[]'::jsonb)
    into v_out
  from (
    select e.* from events e
    where v_filter = 'all'
       or (v_filter = 'withdrawal' and e.type = 'withdrawal')
       or (v_filter = 'cancelled' and e.type = 'cancel')
       or (v_filter not in ('withdrawal', 'cancelled') and e.status = v_filter)
    order by e.ts desc
    limit 200
  ) e;

  return coalesce(v_out, '[]'::jsonb);
end;
$$;

grant execute on function public.wallet_ledger(text) to authenticated;

-- إرجاع الإعداد الافتراضي بعد ما خلصنا
set check_function_bodies = on;

-- ---------------------------------------------------------------------------
-- 12) المرحلة 6: طلبات سحب رصيد المعلم + متجر الكورسات
--
--  السحب: المعلم بيطلب سحب من المتاح (نصيبه − اللي اتحوّل − الطلبات المعلّقة)،
--  والطلب بيفضل معلّق لحد ما المدير يوافق أو يرفض. الموافقة بتسجل تحويل فعلي،
--  والرفض بيرجّع المبلغ للمتاح.
--
--  الكورسات: المعلم بينشئ كورس (سعر أو مجاني) ودروس، وينشره في متجر المنصة،
--  والطالب بيشتريه بنفس مسار الدفع اليدوي (تحويل على محفظة المنصة + صورة)،
--  والمدير هو اللي بيأكد، والنسبة بتتحسب وقت التأكيد زي الاشتراكات.
-- ---------------------------------------------------------------------------
set check_function_bodies = off;

-- 1) جدول طلبات السحب -------------------------------------------------------
create table if not exists public.teacher_withdrawals (
  id           uuid primary key default gen_random_uuid(),
  teacher_id   uuid not null references public.profiles (id) on delete cascade,
  amount       numeric(10, 2) not null check (amount > 0),
  wallet       text not null,
  status       text not null default 'pending',
  reference    text,
  note         text,
  requested_at timestamptz not null default now(),
  decided_at   timestamptz,
  decided_by   uuid references public.profiles (id) on delete set null
);

create index if not exists teacher_withdrawals_teacher_idx
  on public.teacher_withdrawals (teacher_id, requested_at desc);
create index if not exists teacher_withdrawals_status_idx
  on public.teacher_withdrawals (status, requested_at desc);

alter table public.teacher_payouts add column if not exists reference text;
alter table public.teacher_payouts add column if not exists withdrawal_id uuid;

do $$ begin
  alter table public.teacher_payouts add constraint teacher_payouts_withdrawal_fk
    foreign key (withdrawal_id) references public.teacher_withdrawals (id) on delete set null;
exception when duplicate_object then null; end $$;

alter table public.teacher_withdrawals enable row level security;

drop policy if exists teacher_withdrawals_select on public.teacher_withdrawals;
create policy teacher_withdrawals_select on public.teacher_withdrawals for select to authenticated
  using (teacher_id = auth.uid() or public.is_manager());

grant select on public.teacher_withdrawals to authenticated;

-- 2) المتاح للمعلم: نصيبه − اللي اتحوّل − الطلبات المعلّقة -------------------
create or replace function public.teacher_due(p_teacher uuid)
returns numeric
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select coalesce((
           select sum(coalesce(teacher_share, 0)) from public.payments
            where teacher_id = p_teacher and status = 'confirmed'), 0)
       - coalesce((select sum(amount) from public.teacher_payouts
                    where teacher_id = p_teacher), 0)
       - coalesce((select sum(amount) from public.teacher_withdrawals
                    where teacher_id = p_teacher and status = 'pending'), 0);
$$;

grant execute on function public.teacher_due(uuid) to authenticated;

-- 3) طلب سحب (المعلم) -------------------------------------------------------
create or replace function public.request_withdrawal(p_amount numeric, p_wallet text)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid     uuid := auth.uid();
  v_amount  numeric := round(coalesce(p_amount, 0), 2);
  v_wallet  text := nullif(btrim(coalesce(p_wallet, '')), '');
  v_due     numeric;
  v_id      uuid;
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;

  if not exists (select 1 from public.profiles where id = v_uid and role = 'teacher') then
    raise exception 'not_a_teacher';
  end if;

  if v_amount <= 0 then
    raise exception 'invalid_amount';
  end if;

  if v_wallet is null then
    raise exception 'wallet_required';
  end if;

  v_due := public.teacher_due(v_uid);
  if v_amount > v_due then
    raise exception 'amount_exceeds_due';
  end if;

  insert into public.teacher_withdrawals (teacher_id, amount, wallet)
  values (v_uid, v_amount, v_wallet)
  returning id into v_id;

  insert into public.notifications (recipient_id, sender_id, title, body, kind)
  select p.id, v_uid, 'طلب سحب جديد',
         coalesce(nullif(pr.full_name, ''), pr.username, 'معلم') || ' طلب سحب ' || v_amount || ' جنيه.', 'withdrawal'
    from public.profiles p
    join public.profiles pr on pr.id = v_uid
   where p.role = 'manager';

  return v_id;
end;
$$;

grant execute on function public.request_withdrawal(numeric, text) to authenticated;

-- 4) قرار المدير على طلب السحب ---------------------------------------------
create or replace function public.decide_withdrawal(p_id uuid, p_approve boolean default true, p_reference text default null)
returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_w    public.teacher_withdrawals;
  v_ref  text := nullif(btrim(coalesce(p_reference, '')), '');
begin
  if not public.is_manager() then
    raise exception 'manager_only';
  end if;

  select * into v_w from public.teacher_withdrawals where id = p_id;
  if v_w.id is null then
    raise exception 'withdrawal_not_found';
  end if;
  if v_w.status <> 'pending' then
    raise exception 'already_decided';
  end if;

  if coalesce(p_approve, true) then
    update public.teacher_withdrawals
       set status = 'approved', decided_at = now(), decided_by = auth.uid(), reference = v_ref
     where id = p_id;

    insert into public.teacher_payouts (teacher_id, amount, note, reference, created_by, withdrawal_id)
    values (v_w.teacher_id, v_w.amount,
            'سحب بطلب المعلم على محفظة ' || v_w.wallet, v_ref, auth.uid(), p_id);

    insert into public.notifications (recipient_id, sender_id, title, body, kind)
    values (v_w.teacher_id, auth.uid(), 'تم تحويل طلب السحب',
            'المنصة حوّلت لك ' || v_w.amount || ' جنيه على محفظتك.', 'payout');

    return 'approved';
  end if;

  update public.teacher_withdrawals
     set status = 'rejected', decided_at = now(), decided_by = auth.uid(), reference = v_ref
   where id = p_id;

  insert into public.notifications (recipient_id, sender_id, title, body, kind)
  values (v_w.teacher_id, auth.uid(), 'طلب السحب اترفض',
          'طلب سحب ' || v_w.amount || ' جنيه اترفض، والمبلغ رجع للمتاح عندك.', 'payout');

  return 'rejected';
end;
$$;

grant execute on function public.decide_withdrawal(uuid, boolean, text) to authenticated;

-- 5) التحويل المباشر من المدير (بدون طلب) — بيستخدم نفس حساب المتاح ---------
create or replace function public.record_teacher_payout(p_teacher uuid, p_note text default null)
returns numeric
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_due numeric;
begin
  if not public.is_manager() then
    raise exception 'not_allowed';
  end if;

  v_due := public.teacher_due(p_teacher);
  if v_due <= 0 then
    raise exception 'nothing_due';
  end if;

  insert into public.teacher_payouts (teacher_id, amount, note, created_by)
  values (p_teacher, v_due, nullif(btrim(coalesce(p_note, '')), ''), auth.uid());

  insert into public.notifications (recipient_id, sender_id, title, body, kind)
  values (p_teacher, auth.uid(), 'اتحوّل لك مستحقاتك',
          'المنصة حوّلت لك ' || v_due || ' جنيه.', 'payout');

  return v_due;
end;
$$;

grant execute on function public.record_teacher_payout(uuid, text) to authenticated;

-- 6) لوحة السحوبات للمدير ---------------------------------------------------
create or replace function public.manager_withdrawals_board()
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if not public.is_manager() then
    raise exception 'not_allowed';
  end if;

  return jsonb_build_object(
    'pending', coalesce((
      select jsonb_agg(row_to_json(x) order by x."requestedAt")
      from (
        select w.id, w.amount, w.wallet, w.status, w.reference, w.note,
               w.requested_at as "requestedAt",
               w.teacher_id as "teacherId",
               coalesce(nullif(p.full_name, ''), p.username, 'معلم') as "teacherName",
               public.teacher_due(w.teacher_id) as "teacherDue"
        from public.teacher_withdrawals w
        join public.profiles p on p.id = w.teacher_id
        where w.status = 'pending'
      ) x
    ), '[]'::jsonb),
    'history', coalesce((
      select jsonb_agg(row_to_json(y) order by y."requestedAt" desc)
      from (
        select w.id, w.amount, w.wallet, w.status, w.reference,
               w.requested_at as "requestedAt", w.decided_at as "decidedAt",
               coalesce(nullif(p.full_name, ''), p.username, 'معلم') as "teacherName",
               coalesce(nullif(m.full_name, ''), m.username) as "decidedByName"
        from public.teacher_withdrawals w
        join public.profiles p on p.id = w.teacher_id
        left join public.profiles m on m.id = w.decided_by
        where w.status <> 'pending'
        limit 40
      ) y
    ), '[]'::jsonb)
  );
end;
$$;

grant execute on function public.manager_withdrawals_board() to authenticated;

-- 7) سحوبات المعلم (لتاب مستحقاتي) -----------------------------------------
create or replace function public.teacher_withdrawals()
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;

  return jsonb_build_object(
    'available', public.teacher_due(v_uid),
    'requests', coalesce((
      select jsonb_agg(row_to_json(x) order by x."requestedAt" desc)
      from (
        select w.id, w.amount, w.wallet, w.status, w.reference, w.note,
               w.requested_at as "requestedAt", w.decided_at as "decidedAt"
        from public.teacher_withdrawals w
        where w.teacher_id = v_uid
        limit 30
      ) x
    ), '[]'::jsonb)
  );
end;
$$;

grant execute on function public.teacher_withdrawals() to authenticated;


-- 8) حساب المستحق بقى على أساس سجل التحويلات + السحوبات المعلّقة -------------
--    (بدل ما نعلّم الدفعات نفسها، عشان السحب ممكن يكون جزء من المستحق)
create or replace function public.teacher_commission_summary()
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;

  return jsonb_build_object(
    'pct', coalesce((select platform_commission_pct from public.platform_settings where id = true), 20),
    'total', coalesce((select sum(amount) from public.payments
                        where teacher_id = v_uid and status = 'confirmed'), 0),
    'platform', coalesce((select sum(coalesce(platform_share, 0)) from public.payments
                           where teacher_id = v_uid and status = 'confirmed'), 0),
    'share', coalesce((select sum(coalesce(teacher_share, 0)) from public.payments
                        where teacher_id = v_uid and status = 'confirmed'), 0),
    'paidOut', coalesce((select sum(amount) from public.teacher_payouts
                          where teacher_id = v_uid), 0),
    'due', public.teacher_due(v_uid),
    'pendingWithdrawals', coalesce((select sum(amount) from public.teacher_withdrawals
                                     where teacher_id = v_uid and status = 'pending'), 0),
    'students', coalesce((select count(distinct student_id) from public.teacher_subscriptions
                           where teacher_id = v_uid), 0),
    'activeSubs', coalesce((select count(*) from public.teacher_subscriptions
                             where teacher_id = v_uid and status = 'active'), 0),
    'payments', coalesce((
      select jsonb_agg(row_to_json(x) order by x."submittedAt" desc)
      from (
        select pm.id, pm.kind, pm.amount, pm.status,
               pm.student_id as "studentId",
               pm.platform_pct as "platformPct",
               pm.platform_share as "platformShare",
               pm.teacher_share as "teacherShare",
               (pm.payout_id is not null) as "paidOut",
               pm.submitted_at as "submittedAt",
               coalesce(nullif(sp.full_name, ''), sp.username, 'طالب') as "studentName"
        from public.payments pm
        join public.profiles sp on sp.id = pm.student_id
        where pm.teacher_id = v_uid
        limit 30
      ) x
    ), '[]'::jsonb),
    'payouts', coalesce((
      select jsonb_agg(row_to_json(y) order by y."createdAt" desc)
      from (
        select po.id, po.amount, po.note, po.created_at as "createdAt"
        from public.teacher_payouts po
        where po.teacher_id = v_uid
        limit 20
      ) y
    ), '[]'::jsonb)
  );
end;
$$;

create or replace function public.manager_commission_board()
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_pct    numeric;
  v_wallet text;
begin
  if not public.is_manager() then
    raise exception 'not_allowed';
  end if;

  select coalesce(platform_commission_pct, 20),
         coalesce(nullif(btrim(platform_wallet), ''), '01063089918')
    into v_pct, v_wallet
    from public.platform_settings where id = true;

  return jsonb_build_object(
    'pct', coalesce(v_pct, 20),
    'wallet', coalesce(v_wallet, '01063089918'),
    'totals', jsonb_build_object(
      'confirmed', coalesce((select sum(amount) from public.payments where status = 'confirmed'), 0),
      'platform', coalesce((select sum(coalesce(platform_share, 0)) from public.payments where status = 'confirmed'), 0),
      'teachers', coalesce((select sum(coalesce(teacher_share, 0)) from public.payments where status = 'confirmed'), 0),
      'paidOut', coalesce((select sum(amount) from public.teacher_payouts), 0),
      'due', coalesce((select sum(public.teacher_due(p.id)) from public.profiles p
                        where p.role = 'teacher'), 0),
      'pendingWithdrawals', coalesce((select sum(amount) from public.teacher_withdrawals
                                       where status = 'pending'), 0),
      'withdrawalsCount', coalesce((select count(*) from public.teacher_withdrawals
                                     where status = 'pending'), 0)
    ),
    'teachers', coalesce((
      select jsonb_agg(row_to_json(x) order by x."due" desc, x."teacherName")
      from (
        select p.id as "teacherId",
               coalesce(nullif(p.full_name, ''), p.username, 'معلم') as "teacherName",
               coalesce((select count(*) from public.teacher_subscriptions ts
                          where ts.teacher_id = p.id and ts.status = 'active'), 0) as "activeSubs",
               coalesce((select sum(pay.amount) from public.payments pay
                          where pay.teacher_id = p.id and pay.status = 'confirmed'), 0) as "total",
               coalesce((select sum(coalesce(pay.teacher_share, 0)) from public.payments pay
                          where pay.teacher_id = p.id and pay.status = 'confirmed'), 0) as "share",
               coalesce((select sum(pay.platform_share) from public.payments pay
                          where pay.teacher_id = p.id and pay.status = 'confirmed'), 0) as "platform",
               coalesce((select sum(po.amount) from public.teacher_payouts po
                          where po.teacher_id = p.id), 0) as "paidOut",
               public.teacher_due(p.id) as "due"
        from public.profiles p
        where p.role = 'teacher'
      ) x
    ), '[]'::jsonb),
    'pending', coalesce((
      select jsonb_agg(row_to_json(y) order by y."submittedAt" desc)
      from (
        select pm.id, pm.kind, pm.amount, pm.reference, pm.proof_path as "proofPath", pm.note,
               pm.submitted_at as "submittedAt",
               pm.student_id as "studentId",
               coalesce(nullif(st.full_name, ''), st.username, 'طالب') as "studentName",
               pm.teacher_id as "teacherId",
               coalesce(nullif(te.full_name, ''), te.username, 'معلم') as "teacherName"
        from public.payments pm
        join public.profiles st on st.id = pm.student_id
        join public.profiles te on te.id = pm.teacher_id
        where pm.status = 'submitted'
      ) y
    ), '[]'::jsonb),
    'payouts', coalesce((
      select jsonb_agg(row_to_json(z) order by z."createdAt" desc)
      from (
        select po.id, po.amount, po.note, po.created_at as "createdAt",
               po.teacher_id as "teacherId",
               coalesce(nullif(t.full_name, ''), t.username, 'معلم') as "teacherName"
        from public.teacher_payouts po
        join public.profiles t on t.id = po.teacher_id
        limit 20
      ) z
    ), '[]'::jsonb)
  );
end;
$$;

create or replace function public.teacher_subscription_board()
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid    uuid := auth.uid();
  v_pct    numeric;
  v_total  numeric;
  v_share  numeric;
  v_plat   numeric;
  v_paid   numeric;
begin
  perform public.expire_subscriptions();

  select coalesce(platform_commission_pct, 20) into v_pct
    from public.platform_settings where id = true;
  v_pct := coalesce(v_pct, 20);

  select coalesce(sum(amount), 0),
         coalesce(sum(coalesce(teacher_share, 0)), 0),
         coalesce(sum(coalesce(platform_share, 0)), 0)
    into v_total, v_share, v_plat
    from public.payments where teacher_id = v_uid and status = 'confirmed';

  select coalesce(sum(amount), 0) into v_paid
    from public.teacher_payouts where teacher_id = v_uid;

  return jsonb_build_object(
    'requests', coalesce((
      select jsonb_agg(row_to_json(r) order by r."createdAt" desc)
      from (
        select sr.id, sr.kind, sr.status, sr.price, sr.days, sr.note,
               sr.created_at as "createdAt",
               sr.student_id as "studentId",
               coalesce(nullif(sp.full_name, ''), sp.username, 'طالب') as "studentName",
               coalesce(sp.username, '') as username,
               coalesce(sp.email, '') as email
        from public.subscription_requests sr
        join public.profiles sp on sp.id = sr.student_id
        where sr.teacher_id = v_uid
      ) r
    ), '[]'::jsonb),
    'payments', coalesce((
      select jsonb_agg(row_to_json(pay) order by pay."submittedAt" desc)
      from (
        select pm.id, pm.kind, pm.amount, pm.status, pm.reference, pm.proof_path as "proofPath",
               pm.note, pm.submitted_at as "submittedAt", pm.decided_at as "decidedAt",
               pm.decision_note as "decisionNote",
               pm.platform_pct as "platformPct", pm.platform_share as "platformShare",
               pm.teacher_share as "teacherShare", (pm.payout_id is not null) as "paidOut",
               pm.student_id as "studentId",
               coalesce(nullif(sp.full_name, ''), sp.username, 'طالب') as "studentName"
        from public.payments pm
        join public.profiles sp on sp.id = pm.student_id
        where pm.teacher_id = v_uid
      ) pay
    ), '[]'::jsonb),
    'subscribers', coalesce((
      select jsonb_agg(row_to_json(s) order by s."endsOn" desc nulls first)
      from (
        select ts.id, ts.kind, ts.status, ts.price, ts.starts_on as "startsOn", ts.ends_on as "endsOn",
               ts.renewals, ts.student_id as "studentId",
               coalesce(nullif(sp.full_name, ''), sp.username, 'طالب') as "studentName",
               (ts.status = 'active' and (ts.ends_on is null or ts.ends_on >= current_date)) as "canChat"
        from public.teacher_subscriptions ts
        join public.profiles sp on sp.id = ts.student_id
        where ts.teacher_id = v_uid
      ) s
    ), '[]'::jsonb),
    'revenue', jsonb_build_object(
      'confirmed', v_total,
      'teacherShare', v_share,
      'platformShare', v_plat,
      'paidOut', v_paid,
      'due', public.teacher_due(v_uid),
      'platformPct', v_pct,
      'commissionMode', 'percent',
      'teacherPct', 100 - v_pct
    )
  );
end;
$$;

create or replace function public.wallet_summary()
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid    uuid := auth.uid();
  v_role   text;
  v_pct    numeric := 20;
  v_wallet text := '01063089918';
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;

  select coalesce(platform_commission_pct, 20),
         coalesce(nullif(btrim(platform_wallet), ''), '01063089918')
    into v_pct, v_wallet
    from public.platform_settings where id = true;
  v_pct := coalesce(v_pct, 20);
  v_wallet := coalesce(v_wallet, '01063089918');

  select role into v_role from public.profiles where id = v_uid;

  if v_role = 'manager' then
    return jsonb_build_object(
      'role', 'manager',
      'pct', v_pct,
      'wallet', v_wallet,
      'totals', jsonb_build_object(
        'confirmed', coalesce((select sum(amount) from public.payments where status = 'confirmed'), 0),
        'platform', coalesce((select sum(coalesce(platform_share, 0)) from public.payments where status = 'confirmed'), 0),
        'teachers', coalesce((select sum(coalesce(teacher_share, 0)) from public.payments where status = 'confirmed'), 0),
        'paidOut', coalesce((select sum(amount) from public.teacher_payouts), 0),
        'due', coalesce((select sum(public.teacher_due(p.id)) from public.profiles p
                          where p.role = 'teacher'), 0),
        'pendingWithdrawals', coalesce((select sum(amount) from public.teacher_withdrawals
                                         where status = 'pending'), 0),
        'pending', coalesce((select sum(amount) from public.payments where status = 'submitted'), 0),
        'pendingCount', coalesce((select count(*) from public.payments where status = 'submitted'), 0),
        'teachersCount', coalesce((select count(*) from public.profiles where role = 'teacher'), 0)
      )
    );
  end if;

  if v_role = 'teacher' then
    return jsonb_build_object(
      'role', 'teacher',
      'pct', v_pct,
      'total', coalesce((select sum(amount) from public.payments
                          where teacher_id = v_uid and status = 'confirmed'), 0),
      'platform', coalesce((select sum(coalesce(platform_share, 0)) from public.payments
                             where teacher_id = v_uid and status = 'confirmed'), 0),
      'share', coalesce((select sum(coalesce(teacher_share, 0)) from public.payments
                          where teacher_id = v_uid and status = 'confirmed'), 0),
      'paidOut', coalesce((select sum(amount) from public.teacher_payouts
                            where teacher_id = v_uid), 0),
      'due', public.teacher_due(v_uid),
      'pendingWithdrawals', coalesce((select sum(amount) from public.teacher_withdrawals
                                       where teacher_id = v_uid and status = 'pending'), 0),
      'pending', coalesce((select sum(amount) from public.payments
                            where teacher_id = v_uid and status = 'submitted'), 0),
      'students', coalesce((select count(distinct student_id) from public.teacher_subscriptions
                             where teacher_id = v_uid), 0),
      'activeSubs', coalesce((select count(*) from public.teacher_subscriptions
                               where teacher_id = v_uid and status = 'active'), 0)
    );
  end if;

  if v_role = 'student' then
    return jsonb_build_object(
      'role', 'student',
      'paid', coalesce((select sum(amount) from public.payments
                         where student_id = v_uid and status = 'confirmed'), 0),
      'pending', coalesce((select sum(amount) from public.payments
                            where student_id = v_uid and status = 'submitted'), 0),
      'rejected', coalesce((select count(*) from public.payments
                             where student_id = v_uid and status = 'rejected'), 0),
      'subs', coalesce((
        select jsonb_agg(row_to_json(x) order by x."teacherName")
        from (
          select ts.id,
                 ts.kind,
                 ts.status,
                 ts.price,
                 ts.starts_on as "startsOn",
                 ts.ends_on as "endsOn",
                 ts.renewals,
                 ts.teacher_id as "teacherId",
                 coalesce(nullif(tp.full_name, ''), tp.username, 'معلم') as "teacherName",
                 (ts.status = 'active' and (ts.ends_on is null or ts.ends_on >= current_date)) as "canChat"
          from public.teacher_subscriptions ts
          join public.profiles tp on tp.id = ts.teacher_id
          where ts.student_id = v_uid
        ) x
      ), '[]'::jsonb)
    );
  end if;

  if v_role = 'parent' then
    return jsonb_build_object(
      'role', 'parent',
      'spent', coalesce((
        select sum(pm.amount) from public.payments pm
        join public.parent_links pl on pl.student_id = pm.student_id
        where pl.parent_id = v_uid and pl.status = 'approved' and pm.status = 'confirmed'), 0),
      'pending', coalesce((
        select sum(pm.amount) from public.payments pm
        join public.parent_links pl on pl.student_id = pm.student_id
        where pl.parent_id = v_uid and pl.status = 'approved' and pm.status = 'submitted'), 0),
      'children', coalesce((
        select jsonb_agg(row_to_json(c) order by c."studentName")
        from (
          select sp.id as "studentId",
                 coalesce(nullif(sp.full_name, ''), sp.username, 'طالب') as "studentName",
                 coalesce((select sum(pm.amount) from public.payments pm
                            where pm.student_id = sp.id and pm.status = 'confirmed'), 0) as "total",
                 coalesce((select sum(pm.amount) from public.payments pm
                            where pm.student_id = sp.id and pm.status = 'submitted'), 0) as "pending",
                 coalesce((select count(*) from public.teacher_subscriptions ts
                            where ts.student_id = sp.id and ts.status = 'active'), 0) as "activeSubs"
          from public.profiles sp
          join public.parent_links pl on pl.student_id = sp.id
          where pl.parent_id = v_uid and pl.status = 'approved'
        ) c
      ), '[]'::jsonb)
    );
  end if;

  return jsonb_build_object('role', coalesce(v_role, 'other'));
end;
$$;

-- 9) سجل الحركات: يضيف طلبات السحب ------------------------------------------
create or replace function public.wallet_ledger(p_filter text default 'all')
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid    uuid := auth.uid();
  v_role   text;
  v_filter text := lower(coalesce(nullif(btrim(p_filter), ''), 'all'));
  v_out    jsonb;
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;
  if v_filter not in ('all', 'paid', 'pending', 'rejected', 'payout', 'withdrawal') then
    raise exception 'invalid_filter';
  end if;

  select role into v_role from public.profiles where id = v_uid;

  with visible_payments as (
    select pm.*
    from public.payments pm
    where case v_role
            when 'manager' then true
            when 'teacher' then pm.teacher_id = v_uid
            when 'student' then pm.student_id = v_uid
            when 'parent' then exists (
              select 1 from public.parent_links pl
              where pl.parent_id = v_uid and pl.student_id = pm.student_id and pl.status = 'approved')
            else false
          end
  ),
  events as (
    select 'payment'::text as type,
           case vp.status when 'confirmed' then 'paid' when 'rejected' then 'rejected' else 'pending' end as status,
           vp.amount,
           coalesce(vp.decided_at, vp.submitted_at) as ts,
           vp.submitted_at as submitted_at,
           vp.kind,
           vp.reference,
           vp.proof_path,
           coalesce(vp.decision_note, vp.note) as note,
           coalesce(nullif(st.full_name, ''), st.username, 'طالب') as student_name,
           coalesce(nullif(te.full_name, ''), te.username, 'معلم') as teacher_name,
           coalesce(nullif(ac.full_name, ''), ac.username) as actor_name
    from visible_payments vp
    join public.profiles st on st.id = vp.student_id
    join public.profiles te on te.id = vp.teacher_id
    left join public.profiles ac on ac.id = vp.decided_by

    union all

    select 'payout'::text, 'payout'::text, po.amount, po.created_at, po.created_at,
           null, po.reference, null, po.note, null,
           coalesce(nullif(t.full_name, ''), t.username, 'معلم'),
           coalesce(nullif(ac.full_name, ''), ac.username)
    from public.teacher_payouts po
    join public.profiles t on t.id = po.teacher_id
    left join public.profiles ac on ac.id = po.created_by
    where v_role = 'manager' or (v_role = 'teacher' and po.teacher_id = v_uid)

    union all

    select 'withdrawal'::text,
           case w.status when 'approved' then 'payout' when 'rejected' then 'rejected' else 'pending' end,
           w.amount, coalesce(w.decided_at, w.requested_at), w.requested_at,
           'withdrawal', w.wallet, null, w.note, null,
           coalesce(nullif(t.full_name, ''), t.username, 'معلم'),
           coalesce(nullif(ac.full_name, ''), ac.username)
    from public.teacher_withdrawals w
    join public.profiles t on t.id = w.teacher_id
    left join public.profiles ac on ac.id = w.decided_by
    where v_role = 'manager' or (v_role = 'teacher' and w.teacher_id = v_uid)
  )
  select coalesce(jsonb_agg(row_to_json(e) order by e.ts desc), '[]'::jsonb)
    into v_out
  from (
    select e.* from events e
    where v_filter = 'all'
       or (v_filter = 'withdrawal' and e.type = 'withdrawal')
       or (v_filter <> 'withdrawal' and e.status = v_filter)
    order by e.ts desc
    limit 200
  ) e;

  return coalesce(v_out, '[]'::jsonb);
end;
$$;

grant execute on function public.wallet_ledger(text) to authenticated;


-- 10) متجر الكورسات: الجداول ------------------------------------------------
-- نوع الدفعة بقى يقبل 'course' كمان
alter table public.payments drop constraint if exists payments_kind_chk;
alter table public.payments add constraint payments_kind_chk
  check (kind in ('content', 'session', 'course'));

create table if not exists public.courses (
  id           uuid primary key default gen_random_uuid(),
  teacher_id   uuid not null references public.profiles (id) on delete cascade,
  title        text not null,
  description  text,
  cover_path   text,
  price        numeric(10, 2) not null default 0,
  is_published boolean not null default false,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

create index if not exists courses_teacher_idx on public.courses (teacher_id, created_at desc);
create index if not exists courses_published_idx on public.courses (is_published, created_at desc);

create table if not exists public.course_lessons (
  id         uuid primary key default gen_random_uuid(),
  course_id  uuid not null references public.courses (id) on delete cascade,
  title      text not null,
  content    text,
  sort_order integer not null default 0,
  created_at timestamptz not null default now()
);

create index if not exists course_lessons_course_idx on public.course_lessons (course_id, sort_order);

create table if not exists public.course_enrollments (
  course_id  uuid not null references public.courses (id) on delete cascade,
  student_id uuid not null references public.profiles (id) on delete cascade,
  purchase_id uuid references public.payments (id) on delete set null,
  granted_at timestamptz not null default now(),
  primary key (course_id, student_id)
);

alter table public.payments add column if not exists course_id uuid;

do $$ begin
  alter table public.payments add constraint payments_course_fk
    foreign key (course_id) references public.courses (id) on delete set null;
exception when duplicate_object then null; end $$;

create index if not exists payments_course_idx on public.payments (course_id);

-- الصلاحيات ---------------------------------------------------------------
alter table public.courses enable row level security;
alter table public.course_lessons enable row level security;
alter table public.course_enrollments enable row level security;

drop policy if exists courses_select on public.courses;
create policy courses_select on public.courses for select to authenticated
  using (is_published or teacher_id = auth.uid() or public.is_manager());

drop policy if exists courses_insert on public.courses;
create policy courses_insert on public.courses for insert to authenticated
  with check (teacher_id = auth.uid() and public.is_teacher_user(auth.uid()));

drop policy if exists courses_update on public.courses;
create policy courses_update on public.courses for update to authenticated
  using (teacher_id = auth.uid() or public.is_manager());

drop policy if exists courses_delete on public.courses;
create policy courses_delete on public.courses for delete to authenticated
  using (teacher_id = auth.uid() or public.is_manager());

drop policy if exists course_lessons_select on public.course_lessons;
create policy course_lessons_select on public.course_lessons for select to authenticated
  using (
    exists (select 1 from public.courses c where c.id = course_id and c.teacher_id = auth.uid())
    or public.is_manager()
    or exists (select 1 from public.course_enrollments e
                where e.course_id = course_lessons.course_id and e.student_id = auth.uid())
  );

drop policy if exists course_lessons_write on public.course_lessons;
create policy course_lessons_write on public.course_lessons for all to authenticated
  using (exists (select 1 from public.courses c where c.id = course_id and c.teacher_id = auth.uid()))
  with check (exists (select 1 from public.courses c where c.id = course_id and c.teacher_id = auth.uid()));

drop policy if exists course_enrollments_select on public.course_enrollments;
create policy course_enrollments_select on public.course_enrollments for select to authenticated
  using (
    student_id = auth.uid()
    or public.is_manager()
    or exists (select 1 from public.courses c where c.id = course_id and c.teacher_id = auth.uid())
  );

grant select on public.courses to authenticated;
grant insert, update, delete on public.courses to authenticated;
grant select, insert, update, delete on public.course_lessons to authenticated;
grant select on public.course_enrollments to authenticated;

-- 11) إنشاء/تعديل كورس (المعلم) --------------------------------------------
create or replace function public.save_course(
  p_id uuid default null,
  p_title text default null,
  p_description text default null,
  p_price numeric default 0,
  p_published boolean default false,
  p_cover_path text default null
)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid   uuid := auth.uid();
  v_title text := nullif(btrim(coalesce(p_title, '')), '');
  v_price numeric := round(greatest(coalesce(p_price, 0), 0), 2);
  v_id    uuid;
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;
  if not exists (select 1 from public.profiles where id = v_uid and role = 'teacher') then
    raise exception 'not_a_teacher';
  end if;
  if v_title is null then
    raise exception 'title_required';
  end if;

  if p_id is null then
    insert into public.courses (teacher_id, title, description, cover_path, price, is_published)
    values (v_uid, v_title, nullif(btrim(coalesce(p_description, '')), ''),
            nullif(btrim(coalesce(p_cover_path, '')), ''), v_price, coalesce(p_published, false))
    returning id into v_id;
    return v_id;
  end if;

  update public.courses
     set title = v_title,
         description = nullif(btrim(coalesce(p_description, '')), ''),
         cover_path = nullif(btrim(coalesce(p_cover_path, '')), ''),
         price = v_price,
         is_published = coalesce(p_published, is_published),
         updated_at = now()
   where id = p_id and teacher_id = v_uid
   returning id into v_id;

  if v_id is null then
    raise exception 'course_not_found';
  end if;

  return v_id;
end;
$$;

grant execute on function public.save_course(uuid, text, text, numeric, boolean, text) to authenticated;

create or replace function public.delete_course(p_id uuid)
returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if not exists (select 1 from public.courses where id = p_id and teacher_id = auth.uid()) then
    raise exception 'course_not_found';
  end if;
  delete from public.courses where id = p_id and teacher_id = auth.uid();
  return 'deleted';
end;
$$;

grant execute on function public.delete_course(uuid) to authenticated;

-- 12) دروس الكورس -----------------------------------------------------------
create or replace function public.save_course_lesson(
  p_id uuid default null,
  p_course uuid default null,
  p_title text default null,
  p_content text default null,
  p_order integer default 0
)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_title text := nullif(btrim(coalesce(p_title, '')), '');
  v_id    uuid;
begin
  if v_title is null then
    raise exception 'title_required';
  end if;

  if p_id is null then
    if not exists (select 1 from public.courses where id = p_course and teacher_id = auth.uid()) then
      raise exception 'course_not_found';
    end if;
    insert into public.course_lessons (course_id, title, content, sort_order)
    values (p_course, v_title, nullif(btrim(coalesce(p_content, '')), ''), coalesce(p_order, 0))
    returning id into v_id;
    return v_id;
  end if;

  update public.course_lessons l
     set title = v_title,
         content = nullif(btrim(coalesce(p_content, '')), ''),
         sort_order = coalesce(p_order, l.sort_order)
   where l.id = p_id
     and exists (select 1 from public.courses c where c.id = l.course_id and c.teacher_id = auth.uid())
   returning l.id into v_id;

  if v_id is null then
    raise exception 'lesson_not_found';
  end if;
  return v_id;
end;
$$;

grant execute on function public.save_course_lesson(uuid, uuid, text, text, integer) to authenticated;

create or replace function public.delete_course_lesson(p_id uuid)
returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  delete from public.course_lessons l
   where l.id = p_id
     and exists (select 1 from public.courses c where c.id = l.course_id and c.teacher_id = auth.uid());
  return 'deleted';
end;
$$;

grant execute on function public.delete_course_lesson(uuid) to authenticated;

-- 13) كورسات المعلم + مبيعاته ----------------------------------------------
create or replace function public.teacher_courses()
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;

  return coalesce((
    select jsonb_agg(row_to_json(x) order by x."createdAt" desc)
    from (
      select c.id, c.title, coalesce(c.description, '') as description,
             coalesce(c.cover_path, '') as "coverPath",
             c.price, c.is_published as "isPublished",
             c.created_at as "createdAt",
             (select count(*) from public.course_lessons l where l.course_id = c.id) as "lessonsCount",
             (select count(*) from public.course_enrollments e where e.course_id = c.id) as "students",
             coalesce((select sum(pm.amount) from public.payments pm
                        where pm.course_id = c.id and pm.status = 'confirmed'), 0) as "sales",
             coalesce((select sum(coalesce(pm.teacher_share, 0)) from public.payments pm
                        where pm.course_id = c.id and pm.status = 'confirmed'), 0) as "earnings",
             coalesce((select count(*) from public.payments pm
                        where pm.course_id = c.id and pm.status = 'submitted'), 0) as "pendingPurchases"
      from public.courses c
      where c.teacher_id = v_uid
    ) x
  ), '[]'::jsonb);
end;
$$;

grant execute on function public.teacher_courses() to authenticated;

-- 14) المتجر: الكورسات المنشورة --------------------------------------------
create or replace function public.store_courses()
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
begin
  return coalesce((
    select jsonb_agg(row_to_json(x) order by x."createdAt" desc)
    from (
      select c.id, c.title, coalesce(c.description, '') as description,
             coalesce(c.cover_path, '') as "coverPath",
             c.price,
             c.teacher_id as "teacherId",
             coalesce(nullif(t.full_name, ''), t.username, 'معلم') as "teacherName",
             coalesce(t.specialization, '') as "specialization",
             (select count(*) from public.course_lessons l where l.course_id = c.id) as "lessonsCount",
             (select count(*) from public.course_enrollments e where e.course_id = c.id) as "students",
             exists (select 1 from public.course_enrollments e
                      where e.course_id = c.id and e.student_id = v_uid) as enrolled,
             c.created_at as "createdAt"
      from public.courses c
      join public.profiles t on t.id = c.teacher_id
      where c.is_published
    ) x
  ), '[]'::jsonb);
end;
$$;

grant execute on function public.store_courses() to authenticated;

-- 15) تفاصيل كورس (الدروس تظهر للمشتري/المعلم/المدير بس) --------------------
create or replace function public.course_details(p_course uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid      uuid := auth.uid();
  v_course   public.courses;
  v_owner    boolean;
  v_enrolled boolean;
  v_full     boolean;
  v_lessons  jsonb;
begin
  select * into v_course from public.courses where id = p_course;
  if v_course.id is null then
    raise exception 'course_not_found';
  end if;

  v_owner := v_course.teacher_id = v_uid;
  v_enrolled := exists (select 1 from public.course_enrollments e
                         where e.course_id = p_course and e.student_id = v_uid);
  v_full := v_owner or v_enrolled or public.is_manager();

  if not v_full and not v_course.is_published then
    raise exception 'course_not_found';
  end if;

  select coalesce(jsonb_agg(row_to_json(l) order by l."sortOrder"), '[]'::jsonb)
    into v_lessons
  from (
    select cl.id, cl.title,
           case when v_full then coalesce(cl.content, '') else null end as content,
           cl.sort_order as "sortOrder"
    from public.course_lessons cl
    where cl.course_id = p_course
  ) l;

  return jsonb_build_object(
    'id', v_course.id,
    'title', v_course.title,
    'description', coalesce(v_course.description, ''),
    'coverPath', coalesce(v_course.cover_path, ''),
    'price', v_course.price,
    'isPublished', v_course.is_published,
    'teacherId', v_course.teacher_id,
    'teacherName', (select coalesce(nullif(full_name, ''), username, 'معلم')
                      from public.profiles where id = v_course.teacher_id),
    'lessons', v_lessons,
    'enrolled', v_enrolled,
    'isOwner', v_owner,
    'locked', not v_full,
    'myPurchase', (
      select jsonb_build_object('id', pm.id, 'status', pm.status, 'amount', pm.amount,
                                'submittedAt', pm.submitted_at, 'note', pm.decision_note)
      from public.payments pm
      where pm.course_id = p_course and pm.student_id = v_uid
      order by pm.submitted_at desc
      limit 1)
  );
end;
$$;

grant execute on function public.course_details(uuid) to authenticated;

-- 16) شراء كورس (مجاني = فتح فوري، مدفوع = دفع يدوي للمراجعة) ----------------
create or replace function public.buy_course(
  p_course uuid,
  p_reference text default null,
  p_proof_path text default null,
  p_note text default null
)
returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid    uuid := auth.uid();
  v_course public.courses;
  v_name   text;
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;

  select * into v_course from public.courses where id = p_course;
  if v_course.id is null or not v_course.is_published then
    raise exception 'course_not_found';
  end if;

  if not exists (select 1 from public.profiles where id = v_uid and role = 'student') then
    raise exception 'not_a_student';
  end if;

  if exists (select 1 from public.course_enrollments e
              where e.course_id = p_course and e.student_id = v_uid) then
    raise exception 'already_enrolled';
  end if;

  select coalesce(nullif(full_name, ''), username, 'طالب') into v_name
    from public.profiles where id = v_uid;

  if coalesce(v_course.price, 0) <= 0 then
    insert into public.course_enrollments (course_id, student_id)
    values (p_course, v_uid)
    on conflict do nothing;

    insert into public.notifications (recipient_id, sender_id, title, body, kind)
    values (v_course.teacher_id, v_uid, 'طالب فتح كورسك',
            v_name || ' فتح كورس «' || v_course.title || '» (مجاني).', 'course');

    return 'enrolled';
  end if;

  if nullif(btrim(coalesce(p_proof_path, '')), '') is null then
    raise exception 'proof_required';
  end if;

  insert into public.payments (teacher_id, student_id, kind, amount, reference, proof_path,
                               note, status, period_days, course_id)
  values (v_course.teacher_id, v_uid, 'course', v_course.price,
          nullif(btrim(coalesce(p_reference, '')), ''), p_proof_path,
          nullif(btrim(coalesce(p_note, '')), ''), 'submitted', 0, p_course);

  insert into public.notifications (recipient_id, sender_id, title, body, kind)
  select p.id, v_uid, 'طلب شراء كورس',
         v_name || ' اشترى كورس «' || v_course.title || '» بمبلغ ' || v_course.price || ' جنيه.', 'course'
    from public.profiles p where p.role = 'manager';

  return 'submitted';
end;
$$;

grant execute on function public.buy_course(uuid, text, text, text) to authenticated;

-- 17) لوحة كورسات المدير ----------------------------------------------------
create or replace function public.manager_courses_board()
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if not public.is_manager() then
    raise exception 'not_allowed';
  end if;

  return jsonb_build_object(
    'courses', coalesce((
      select jsonb_agg(row_to_json(x) order by x."createdAt" desc)
      from (
        select c.id, c.title, c.price, c.is_published as "isPublished",
               c.created_at as "createdAt",
               coalesce(nullif(t.full_name, ''), t.username, 'معلم') as "teacherName",
               (select count(*) from public.course_lessons l where l.course_id = c.id) as "lessonsCount",
               (select count(*) from public.course_enrollments e where e.course_id = c.id) as "students",
               coalesce((select sum(pm.amount) from public.payments pm
                          where pm.course_id = c.id and pm.status = 'confirmed'), 0) as "sales",
               coalesce((select sum(coalesce(pm.platform_share, 0)) from public.payments pm
                          where pm.course_id = c.id and pm.status = 'confirmed'), 0) as "platformShare"
        from public.courses c
        join public.profiles t on t.id = c.teacher_id
      ) x
    ), '[]'::jsonb),
    'pending', coalesce((
      select jsonb_agg(row_to_json(y) order by y."submittedAt")
      from (
        select pm.id, pm.amount, pm.reference, pm.proof_path as "proofPath", pm.note,
               pm.submitted_at as "submittedAt",
               pm.course_id as "courseId",
               coalesce(c.title, 'كورس') as "courseTitle",
               coalesce(nullif(st.full_name, ''), st.username, 'طالب') as "studentName",
               coalesce(nullif(te.full_name, ''), te.username, 'معلم') as "teacherName"
        from public.payments pm
        left join public.courses c on c.id = pm.course_id
        join public.profiles st on st.id = pm.student_id
        join public.profiles te on te.id = pm.teacher_id
        where pm.kind = 'course' and pm.status = 'submitted'
      ) y
    ), '[]'::jsonb)
  );
end;
$$;

grant execute on function public.manager_courses_board() to authenticated;

-- إرجاع الإعداد الافتراضي بعد ما خلصنا
set check_function_bodies = on;

-- 18) تأكيد الدفع: بيفتح الكورس كمان (نفس تأكيد المدير) ----------------------
create or replace function public.confirm_payment(p_payment uuid, p_approve boolean default true, p_note text default null)
returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_pay    public.payments;
  v_days   integer;
  v_pct    numeric;
  v_plat   numeric;
  v_teach  numeric;
  v_label  text;
  v_teacher uuid;
  v_class  text;
  v_minutes integer;
  v_start  timestamptz;
  v_end    timestamptz;
  v_credit numeric := 0;
begin
  if auth.uid() is null then
    raise exception 'not_authenticated';
  end if;

  -- الفلوس بتتحصّل على محفظة المنصة، فالتأكيد للمدير بس
  if not public.is_manager() then
    raise exception 'manager_only';
  end if;

  select * into v_pay from public.payments where id = p_payment;
  if v_pay.id is null then
    raise exception 'payment_not_found';
  end if;
  if v_pay.status = 'confirmed' then
    raise exception 'already_confirmed';
  end if;

  v_days := coalesce(nullif(v_pay.period_days, 0), 30);
  v_label := case when v_pay.kind = 'content' then 'المحتوى' else 'الحصة' end;
  v_teacher := v_pay.teacher_id;
  select coalesce(name, '') into v_class from public.classes where teacher_id = v_teacher limit 1;

  -- كورس: التأكيد بيفتح الكورس للطالب بدل ما يفتح اشتراك
  if v_pay.kind = 'course' then
    if v_pay.course_id is null then
      raise exception 'course_not_found';
    end if;

    if coalesce(p_approve, true) then
      select coalesce(platform_commission_pct, 20) into v_pct
        from public.platform_settings where id = true;
      v_pct := coalesce(v_pct, 20);
      v_plat := round(v_pay.amount * v_pct / 100, 2);
      v_teach := v_pay.amount - v_plat;

      update public.payments
         set status = 'confirmed',
             decided_at = now(),
             decided_by = auth.uid(),
             decision_note = nullif(btrim(coalesce(p_note, '')), ''),
             platform_pct = v_pct,
             platform_share = v_plat,
             teacher_share = v_teach
       where id = p_payment;

      insert into public.course_enrollments (course_id, student_id, purchase_id)
      values (v_pay.course_id, v_pay.student_id, p_payment)
      on conflict (course_id, student_id) do update set purchase_id = excluded.purchase_id;

      insert into public.notifications (recipient_id, sender_id, title, body, kind)
      values (v_pay.student_id, auth.uid(), 'تم تأكيد شراء الكورس',
              'الكورس اتفتح لك — تقدر تشوف دروسه من المتجر.', 'course');

      insert into public.notifications (recipient_id, sender_id, title, body, kind)
      values (v_pay.teacher_id, auth.uid(), 'اتبيع كورس',
              'طالب اشترى كورس بمبلغ ' || v_pay.amount || ' جنيه. نصيبك ' || v_teach || ' جنيه.', 'course');

      return 'confirmed';
    end if;

    update public.payments
       set status = 'rejected', decided_at = now(), decided_by = auth.uid(),
           decision_note = nullif(btrim(coalesce(p_note, '')), '')
     where id = p_payment;

    insert into public.notifications (recipient_id, sender_id, title, body, kind)
    values (v_pay.student_id, auth.uid(), 'شراء الكورس اترفض',
            'الدفعة اترفضت.' || coalesce(' السبب: ' || nullif(btrim(p_note), ''), ''), 'course');

    return 'rejected';
  end if;

  if coalesce(p_approve, true) then
    -- النسبة وقت الدفع بس هي اللي بتتحسب
    select coalesce(platform_commission_pct, 20) into v_pct
      from public.platform_settings where id = true;
    v_pct := coalesce(v_pct, 20);
    v_plat := round(v_pay.amount * v_pct / 100, 2);
    v_teach := v_pay.amount - v_plat;

    update public.payments
       set status = 'confirmed',
           decided_at = now(),
           decided_by = auth.uid(),
           decision_note = nullif(btrim(coalesce(p_note, '')), ''),
           platform_pct = v_pct,
           platform_share = v_plat,
           teacher_share = v_teach
     where id = p_payment;

    -- الحصة: المدة والبداية اللي المعلم حددها وقت الموافقة
    if v_pay.kind = 'session' then
      select coalesce(nullif(sr.duration_minutes, 0), 60), coalesce(sr.starts_at, now())
        into v_minutes, v_start
        from public.subscription_requests sr where sr.id = v_pay.request_id;
      v_minutes := coalesce(v_minutes, 60);
      v_start := coalesce(v_start, now());
      v_end := v_start + make_interval(mins => v_minutes);
    end if;

    insert into public.teacher_subscriptions
      (teacher_id, student_id, kind, status, price, starts_on, ends_on,
       duration_minutes, starts_at, ends_at, last_payment_id, renewals)
    values
      (v_pay.teacher_id, v_pay.student_id, v_pay.kind, 'active', v_pay.amount,
       current_date,
       case when v_pay.kind = 'session' then (v_end)::date else current_date + v_days end,
       v_minutes, v_start, v_end, p_payment, 0)
    on conflict (teacher_id, student_id, kind) do update
       set status           = 'active',
           price            = excluded.price,
           starts_on        = least(public.teacher_subscriptions.starts_on, current_date),
           ends_on          = case when v_pay.kind = 'session' then (v_end)::date
                                   else greatest(coalesce(public.teacher_subscriptions.ends_on, current_date), current_date) + v_days end,
           duration_minutes = v_minutes,
           starts_at        = v_start,
           ends_at          = v_end,
           last_payment_id  = excluded.last_payment_id,
           renewals         = public.teacher_subscriptions.renewals + 1,
           updated_at       = now();

    update public.subscription_requests set status = 'active' where id = v_pay.request_id;

    select coalesce(credit_used, 0) into v_credit from public.subscription_requests where id = v_pay.request_id;
    v_credit := least(coalesce(v_credit, 0), greatest(public.student_credit_balance(v_pay.student_id), 0));
    if v_credit > 0 then
      insert into public.student_credit_ledger (student_id, delta, reason, ref)
      values (v_pay.student_id, -v_credit, 'used_on_request', v_pay.request_id);
    end if;

    insert into public.notifications (recipient_id, sender_id, title, body, kind)
    values (v_pay.student_id, auth.uid(), 'تم تأكيد الدفع',
            'اشتراك ' || v_label || ' اتفعّل — الشات مع المعلم بقى متاح.', 'payment');

    insert into public.notifications (recipient_id, sender_id, title, body, kind)
    values (v_pay.teacher_id, auth.uid(), 'دفعة طالب اتأكدت',
            'دفعة بمبلغ ' || v_pay.amount || ' جنيه اتأكدت. نصيبك ' || v_teach ||
            ' جنيه ونصيب المنصة ' || v_plat || ' جنيه.', 'payment');

    return 'confirmed';
  end if;

  update public.payments
     set status = 'rejected', decided_at = now(), decided_by = auth.uid(),
         decision_note = nullif(btrim(coalesce(p_note, '')), '')
   where id = p_payment;

  insert into public.notifications (recipient_id, sender_id, title, body, kind)
  values (v_pay.student_id, auth.uid(), 'الدفعة اترفضت',
          'الدفعة اترفضت.' || coalesce(' السبب: ' || nullif(btrim(p_note), ''), ''), 'payment');

  return 'rejected';
end;
$$;

grant execute on function public.confirm_payment(uuid, boolean, text) to authenticated;

-- 19) الحصص: مدة يحددها المعلم + إلغاء + رصيد دائن --------------------------
alter table public.teacher_subscriptions add column if not exists duration_minutes integer;
alter table public.teacher_subscriptions add column if not exists starts_at timestamptz;
alter table public.teacher_subscriptions add column if not exists ends_at timestamptz;

alter table public.subscription_requests add column if not exists duration_minutes integer;
alter table public.subscription_requests add column if not exists starts_at timestamptz;
alter table public.subscription_requests add column if not exists credit_used numeric(10, 2) not null default 0;

create table if not exists public.student_credit_ledger (
  id         uuid primary key default gen_random_uuid(),
  student_id uuid not null references public.profiles (id) on delete cascade,
  delta      numeric(10, 2) not null,
  reason     text not null default 'credit',
  ref        uuid,
  created_at timestamptz not null default now()
);

create index if not exists student_credit_student_idx
  on public.student_credit_ledger (student_id, created_at desc);

alter table public.student_credit_ledger enable row level security;

drop policy if exists student_credit_select on public.student_credit_ledger;
create policy student_credit_select on public.student_credit_ledger for select to authenticated
  using (student_id = auth.uid() or public.is_manager());

grant select on public.student_credit_ledger to authenticated;

create or replace function public.student_credit_balance(p_student uuid)
returns numeric
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select coalesce(sum(delta), 0) from public.student_credit_ledger where student_id = p_student;
$$;

grant execute on function public.student_credit_balance(uuid) to authenticated;

-- الحصة سارية لو الاشتراك نشط ولحد دلوقتي جوه المدة
create or replace function public.subscription_live(p_sub public.teacher_subscriptions)
returns boolean
language sql
stable
as $$
  select p_sub.status = 'active'
     and case
           when p_sub.ends_at is not null then now() < p_sub.ends_at
           when p_sub.ends_on is not null then p_sub.ends_on >= current_date
           else true
         end;
$$;

-- 20) الطالب يشوف رصيده الدائن وسجل الحصص -----------------------------------
create or replace function public.my_credits()
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;

  return jsonb_build_object(
    'balance', public.student_credit_balance(v_uid),
    'entries', coalesce((
      select jsonb_agg(row_to_json(x) order by x."createdAt" desc)
      from (
        select id, delta, reason, ref, created_at as "createdAt"
        from public.student_credit_ledger
        where student_id = v_uid
        limit 40
      ) x
    ), '[]'::jsonb)
  );
end;
$$;

grant execute on function public.my_credits() to authenticated;

-- 21) موافقة المعلم على طلب: بيحدد مدة الحصة وبدايتها ------------------------
-- النسخة القديمة (٣ بارامترات) بتتشال عشان النداء بـ ٣ بارامترات يبقى unambiguous
drop function if exists public.decide_subscription_request(uuid, boolean, text);

create or replace function public.decide_subscription_request(
  p_request uuid,
  p_approve boolean default true,
  p_note text default null,
  p_duration_minutes integer default null,
  p_starts_at timestamptz default null
)
returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_req     public.subscription_requests;
  v_label   text;
  v_days    integer;
  v_minutes integer;
  v_start   timestamptz;
  v_end     timestamptz;
  v_credit  numeric := 0;
begin
  if auth.uid() is null then
    raise exception 'not_authenticated';
  end if;

  select * into v_req from public.subscription_requests where id = p_request;
  if v_req.id is null then
    raise exception 'request_not_found';
  end if;

  if not (v_req.teacher_id = auth.uid() or public.is_manager()) then
    raise exception 'not_your_request';
  end if;

  v_label := case when v_req.kind = 'content' then 'المحتوى' else 'الحصة' end;
  v_days  := coalesce(nullif(v_req.days, 0), 30);

  if v_req.kind = 'session' then
    v_minutes := coalesce(nullif(p_duration_minutes, 0), nullif(v_req.duration_minutes, 0), 60);
    v_start   := coalesce(p_starts_at, v_req.starts_at, now());
    v_end     := v_start + make_interval(mins => v_minutes);
  end if;

  if coalesce(p_approve, true) then
    v_credit := least(coalesce(v_req.credit_used, 0), greatest(public.student_credit_balance(v_req.student_id), 0));

    if coalesce(v_req.price, 0) <= 0 then
      -- مجاني: الاشتراك بيفتح على طول بعد الموافقة
      insert into public.teacher_subscriptions
        (teacher_id, student_id, kind, status, price, starts_on, ends_on, duration_minutes, starts_at, ends_at, renewals)
      values (v_req.teacher_id, v_req.student_id, v_req.kind, 'active', 0, current_date,
              case when v_req.kind = 'session' then (v_end)::date else current_date + v_days end,
              v_minutes, v_start, v_end, 0)
      on conflict (teacher_id, student_id, kind) do update
         set status           = 'active',
             price            = 0,
             starts_on        = least(public.teacher_subscriptions.starts_on, current_date),
             ends_on          = case when v_req.kind = 'session' then (v_end)::date
                                     else greatest(coalesce(public.teacher_subscriptions.ends_on, current_date), current_date) + v_days end,
             duration_minutes = v_minutes,
             starts_at        = v_start,
             ends_at          = v_end,
             renewals         = public.teacher_subscriptions.renewals + 1,
             updated_at       = now();

      if v_credit > 0 then
        insert into public.student_credit_ledger (student_id, delta, reason, ref)
        values (v_req.student_id, -v_credit, 'used_on_request', p_request);
      end if;

      update public.subscription_requests
         set status = 'active', decided_at = now(), decided_by = auth.uid(),
             note = coalesce(p_note, note), duration_minutes = v_minutes, starts_at = v_start
       where id = p_request;

      insert into public.notifications (recipient_id, sender_id, title, body, kind)
      values (v_req.student_id, auth.uid(), 'تم قبول اشتراكك',
              'اشتراك ' || v_label || ' اتفتح' ||
              case when v_req.kind = 'session' then ' من ' || to_char(v_start, 'YYYY-MM-DD HH24:MI') || ' لمدة ' || v_minutes || ' دقيقة.'
                   else ' لمدة ' || v_days || ' يوم.' end, 'subscription');

      return 'active';
    end if;

    update public.subscription_requests
       set status = 'approved', decided_at = now(), decided_by = auth.uid(),
           note = coalesce(p_note, note), duration_minutes = v_minutes, starts_at = v_start
     where id = p_request;

    insert into public.notifications (recipient_id, sender_id, title, body, kind)
    values (v_req.student_id, auth.uid(), 'تم قبول طلب الاشتراك',
            'حوّل ' || v_req.price || ' جنيه فودافون كاش وابعت صورة التحويل عشان يتفعّل اشتراك ' || v_label || '.', 'subscription');

    return 'approved';
  end if;

  update public.subscription_requests
     set status = 'rejected', decided_at = now(), decided_by = auth.uid(), note = coalesce(p_note, note)
   where id = p_request;

  insert into public.notifications (recipient_id, sender_id, title, body, kind)
  values (v_req.student_id, auth.uid(), 'طلب الاشتراك اترفض',
          'طلب اشتراك ' || v_label || ' اترفض.', 'subscription');

  return 'rejected';
end;
$$;

grant execute on function public.decide_subscription_request(uuid, boolean, text, integer, timestamptz) to authenticated;

-- 22) إلغاء حصة (المعلم أو المدير) ------------------------------------------
create or replace function public.cancel_session(p_sub uuid)
returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_sub    public.teacher_subscriptions;
  v_before boolean;
  v_refund numeric;
begin
  select * into v_sub from public.teacher_subscriptions where id = p_sub;
  if v_sub.id is null then
    raise exception 'subscription_not_found';
  end if;
  if v_sub.kind <> 'session' then
    raise exception 'not_a_session';
  end if;
  if not (v_sub.teacher_id = auth.uid() or public.is_manager()) then
    raise exception 'not_your_session';
  end if;
  if v_sub.status = 'cancelled' then
    raise exception 'already_cancelled';
  end if;

  v_before := v_sub.starts_at is null or now() < v_sub.starts_at;

  update public.teacher_subscriptions
     set status = 'cancelled', updated_at = now()
   where id = p_sub;

  if v_before and coalesce(v_sub.price, 0) > 0 then
    v_refund := v_sub.price;
    insert into public.student_credit_ledger (student_id, delta, reason, ref)
    values (v_sub.student_id, v_refund, 'session_cancelled', p_sub);

    insert into public.notifications (recipient_id, sender_id, title, body, kind)
    values (v_sub.student_id, auth.uid(), 'الحصة اتلغت',
            'المعلم لغى الحصة قبل ما تبدأ، ورجع لك ' || v_refund || ' جنيه رصيد تقدر تستخدمه في طلب تاني.', 'session');
  else
    insert into public.notifications (recipient_id, sender_id, title, body, kind)
    values (v_sub.student_id, auth.uid(), 'الحصة اتلغت',
            'المعلم لغى الحصة بعد ما بدأت، فمفيش رجوع للمبلغ.', 'session');
  end if;

  return 'cancelled';
end;
$$;

grant execute on function public.cancel_session(uuid) to authenticated;

-- إرجاع الإعداد الافتراضي بعد ما خلصنا
set check_function_bodies = on;

-- 23) طلب الاشتراك: بيخصم الرصيد الدائن من السعر ----------------------------
create or replace function public.request_subscription(p_teacher uuid, p_kind text default 'content', p_note text default null)
returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid   uuid := auth.uid();
  v_role  public.user_role;
  v_name  text;
  v_tp    public.teacher_profiles;
  v_price numeric := 0;
  v_days  integer := 30;
  v_kind  text := coalesce(nullif(p_kind, ''), 'content');
  v_credit numeric := 0;
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;

  select role, coalesce(nullif(full_name, ''), username) into v_role, v_name
    from public.profiles where id = v_uid;

  if v_role is distinct from 'student' then
    raise exception 'not_a_student';
  end if;

  if v_kind not in ('content', 'session') then
    raise exception 'invalid_kind';
  end if;

  if not exists (
    select 1 from public.profiles p where p.id = p_teacher and p.role = 'teacher' and p.status = 'active'
  ) then
    raise exception 'teacher_not_found';
  end if;

  select * into v_tp from public.teacher_profiles where teacher_id = p_teacher;
  if v_kind = 'content' then
    v_price := coalesce(v_tp.content_price, 0);
    v_days  := coalesce(v_tp.content_days, 30);
  else
    v_price := coalesce(v_tp.session_price, 0);
    v_days  := 1;
  end if;

  -- الاشتراك الساري بيمنع طلب نفس النوع بس (المحتوى والحصة حاجتين مستقلتين)
  if exists (
    select 1 from public.teacher_subscriptions s
    where s.teacher_id = p_teacher and s.student_id = v_uid
      and s.kind = v_kind
      and s.status = 'active' and (s.ends_on is null or s.ends_on >= current_date)
  ) then
    raise exception 'already_subscribed';
  end if;

  -- الرصيد الدائن بيتخصم من سعر الطلب الجديد
  v_credit := least(greatest(public.student_credit_balance(v_uid), 0), v_price);
  v_price := v_price - v_credit;

  insert into public.subscription_requests (teacher_id, student_id, kind, price, days, status, note, credit_used)
  values (p_teacher, v_uid, v_kind, v_price, v_days, 'pending', nullif(btrim(coalesce(p_note, '')), ''), v_credit)
  on conflict (teacher_id, student_id, kind) do update
     set price      = excluded.price,
         days       = excluded.days,
         credit_used = excluded.credit_used,
         status     = 'pending',
         note       = excluded.note,
         created_at = now(),
         decided_at = null,
         decided_by = null;

  insert into public.notifications (recipient_id, sender_id, title, body, kind)
  values (p_teacher, v_uid, 'طلب اشتراك جديد',
          coalesce(v_name, 'طالب') || ' طلب اشتراك ' ||
          case when v_kind = 'content' then 'المحتوى' else 'الحصة' end, 'subscription');

  return 'pending';
end;
$$;

grant execute on function public.request_subscription(uuid, text, text) to authenticated;

-- إرجاع الإعداد الافتراضي بعد ما خلصنا
set check_function_bodies = on;

-- 24) إلغاء اشتراك طالب (المعلم صاحبه أو المدير) -----------------------------
create table if not exists public.subscription_cancellations (
  id           uuid primary key default gen_random_uuid(),
  subscription_id uuid references public.teacher_subscriptions (id) on delete set null,
  teacher_id   uuid not null references public.profiles (id) on delete cascade,
  student_id   uuid not null references public.profiles (id) on delete cascade,
  kind         text,
  reason       text,
  cancelled_by uuid references public.profiles (id) on delete set null,
  created_at   timestamptz not null default now()
);

create index if not exists sub_cancel_teacher_idx
  on public.subscription_cancellations (teacher_id, created_at desc);

alter table public.subscription_cancellations enable row level security;

drop policy if exists sub_cancel_select on public.subscription_cancellations;
create policy sub_cancel_select on public.subscription_cancellations for select to authenticated
  using (teacher_id = auth.uid() or student_id = auth.uid() or public.is_manager());

grant select on public.subscription_cancellations to authenticated;

create or replace function public.cancel_subscription(p_sub uuid, p_reason text default null)
returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_sub    public.teacher_subscriptions;
  v_before boolean;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
begin
  if auth.uid() is null then
    raise exception 'not_authenticated';
  end if;

  select * into v_sub from public.teacher_subscriptions where id = p_sub;
  if v_sub.id is null then
    raise exception 'subscription_not_found';
  end if;

  -- المعلم صاحب الاشتراك بس (أو المدير)
  if not (v_sub.teacher_id = auth.uid() or public.is_manager()) then
    raise exception 'not_your_subscription';
  end if;

  if v_sub.status = 'cancelled' then
    raise exception 'already_cancelled';
  end if;

  v_before := case
                when v_sub.starts_at is not null then now() < v_sub.starts_at
                else true
              end;

  update public.teacher_subscriptions
     set status = 'cancelled', updated_at = now()
   where id = p_sub;

  insert into public.subscription_cancellations
    (subscription_id, teacher_id, student_id, kind, reason, cancelled_by)
  values (p_sub, v_sub.teacher_id, v_sub.student_id, v_sub.kind, v_reason, auth.uid());

  -- حصة مدفوعة اتلغت قبل ما تبدأ: المبلغ يرجع رصيد للطالب
  if v_sub.kind = 'session' and v_before and coalesce(v_sub.price, 0) > 0 then
    insert into public.student_credit_ledger (student_id, delta, reason, ref)
    values (v_sub.student_id, v_sub.price, 'session_cancelled', p_sub);

    insert into public.notifications (recipient_id, sender_id, title, body, kind)
    values (v_sub.student_id, auth.uid(), 'الحصة اتلغت',
            'المعلم لغى الحصة قبل ما تبدأ، ورجع لك ' || v_sub.price || ' جنيه رصيد تستخدمه في طلب تاني.' ||
            coalesce(' السبب: ' || v_reason, ''), 'session');
  else
    insert into public.notifications (recipient_id, sender_id, title, body, kind)
    values (v_sub.student_id, auth.uid(), 'الاشتراك اتلغى',
            'المعلم لغى ' || case when v_sub.kind = 'content' then 'اشتراك المحتوى' else 'الحصة' end ||
            '، والوصول والشات اتقفلوا.' || coalesce(' السبب: ' || v_reason, ''), 'subscription');
  end if;

  return 'cancelled';
end;
$$;

grant execute on function public.cancel_subscription(uuid, text) to authenticated;

-- 25) سجل الحركات: يضيف إلغاء الاشتراكات --------------------------------
create or replace function public.wallet_ledger(p_filter text default 'all')
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid    uuid := auth.uid();
  v_role   text;
  v_filter text := lower(coalesce(nullif(btrim(p_filter), ''), 'all'));
  v_out    jsonb;
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;
  if v_filter not in ('all', 'paid', 'pending', 'rejected', 'payout', 'withdrawal', 'cancelled') then
    raise exception 'invalid_filter';
  end if;

  select role into v_role from public.profiles where id = v_uid;

  with visible_payments as (
    select pm.*
    from public.payments pm
    where case v_role
            when 'manager' then true
            when 'teacher' then pm.teacher_id = v_uid
            when 'student' then pm.student_id = v_uid
            when 'parent' then exists (
              select 1 from public.parent_links pl
              where pl.parent_id = v_uid and pl.student_id = pm.student_id and pl.status = 'approved')
            else false
          end
  ),
  events as (
    select 'payment'::text as type,
           case vp.status when 'confirmed' then 'paid' when 'rejected' then 'rejected' else 'pending' end as status,
           vp.amount, coalesce(vp.decided_at, vp.submitted_at) as ts, vp.submitted_at as submitted_at,
           vp.kind, vp.reference, vp.proof_path,
           coalesce(vp.decision_note, vp.note) as note,
           coalesce(nullif(st.full_name, ''), st.username, 'طالب') as student_name,
           coalesce(nullif(te.full_name, ''), te.username, 'معلم') as teacher_name,
           coalesce(nullif(ac.full_name, ''), ac.username) as actor_name
    from visible_payments vp
    join public.profiles st on st.id = vp.student_id
    join public.profiles te on te.id = vp.teacher_id
    left join public.profiles ac on ac.id = vp.decided_by

    union all

    select 'payout'::text, 'payout'::text, po.amount, po.created_at, po.created_at,
           null, po.reference, null, po.note, null,
           coalesce(nullif(t.full_name, ''), t.username, 'معلم'),
           coalesce(nullif(ac.full_name, ''), ac.username)
    from public.teacher_payouts po
    join public.profiles t on t.id = po.teacher_id
    left join public.profiles ac on ac.id = po.created_by
    where v_role = 'manager' or (v_role = 'teacher' and po.teacher_id = v_uid)

    union all

    select 'withdrawal'::text,
           case w.status when 'approved' then 'payout' when 'rejected' then 'rejected' else 'pending' end,
           w.amount, coalesce(w.decided_at, w.requested_at), w.requested_at,
           'withdrawal', w.wallet, null, w.note, null,
           coalesce(nullif(t.full_name, ''), t.username, 'معلم'),
           coalesce(nullif(ac.full_name, ''), ac.username)
    from public.teacher_withdrawals w
    join public.profiles t on t.id = w.teacher_id
    left join public.profiles ac on ac.id = w.decided_by
    where v_role = 'manager' or (v_role = 'teacher' and w.teacher_id = v_uid)

    union all

    select 'cancel'::text, 'cancelled'::text, coalesce(ts2.price, 0), sc.created_at, sc.created_at,
           coalesce(sc.kind, ts2.kind), null, null,
           sc.reason,
           coalesce(nullif(st.full_name, ''), st.username, 'طالب'),
           coalesce(nullif(t.full_name, ''), t.username, 'معلم'),
           coalesce(nullif(ac.full_name, ''), ac.username)
    from public.subscription_cancellations sc
    left join public.teacher_subscriptions ts2 on ts2.id = sc.subscription_id
    join public.profiles st on st.id = sc.student_id
    join public.profiles t on t.id = sc.teacher_id
    left join public.profiles ac on ac.id = sc.cancelled_by
    where v_role = 'manager' or sc.teacher_id = v_uid or sc.student_id = v_uid
  )
  select coalesce(jsonb_agg(row_to_json(e) order by e.ts desc), '[]'::jsonb)
    into v_out
  from (
    select e.* from events e
    where v_filter = 'all'
       or (v_filter = 'withdrawal' and e.type = 'withdrawal')
       or (v_filter = 'cancelled' and e.type = 'cancel')
       or (v_filter not in ('withdrawal', 'cancelled') and e.status = v_filter)
    order by e.ts desc
    limit 200
  ) e;

  return coalesce(v_out, '[]'::jsonb);
end;
$$;

grant execute on function public.wallet_ledger(text) to authenticated;

-- إرجاع الإعداد الافتراضي بعد ما خلصنا
set check_function_bodies = on;

-- ---------------------------------------------------------------------------
-- 26) المرحلة 7: فيديو دروس الكورس + تقدم الطالب
--  - bucket جديد 'courses' (خاص): المسار <course_id>/<teacher_uid>/<file>
--  - الفيديو يتشاف للمشتري/المعلم/المدير بس، والدروس المعلّمة كمعاينة للكل
--  - تقدم الطالب في كل درس بيتسجل
-- ---------------------------------------------------------------------------
set check_function_bodies = off;

alter table public.course_lessons add column if not exists video_path text;
alter table public.course_lessons add column if not exists is_preview boolean not null default false;

create table if not exists public.course_progress (
  student_id  uuid not null references public.profiles (id) on delete cascade,
  lesson_id   uuid not null references public.course_lessons (id) on delete cascade,
  watched_sec integer not null default 0,
  completed   boolean not null default false,
  updated_at  timestamptz not null default now(),
  primary key (student_id, lesson_id)
);

alter table public.course_progress enable row level security;

drop policy if exists course_progress_select on public.course_progress;
create policy course_progress_select on public.course_progress for select to authenticated
  using (student_id = auth.uid() or public.is_manager());

grant select on public.course_progress to authenticated;

-- bucket الفيديوهات ---------------------------------------------------------
insert into storage.buckets (id, name, public)
values ('courses', 'courses', false)
on conflict (id) do nothing;

drop policy if exists course_videos_read on storage.objects;
create policy course_videos_read on storage.objects for select to authenticated
  using (
    bucket_id = 'courses'
    and (
      public.is_manager()
      or exists (
        select 1 from public.courses c
        where c.id = public.safe_uuid((storage.foldername(name))[1])
          and c.teacher_id = auth.uid()
      )
      or exists (
        select 1 from public.course_enrollments e
        where e.course_id = public.safe_uuid((storage.foldername(name))[1])
          and e.student_id = auth.uid()
      )
      or exists (
        select 1 from public.course_lessons l
        where l.video_path = storage.objects.name and l.is_preview
      )
    )
  );

drop policy if exists course_videos_write on storage.objects;
create policy course_videos_write on storage.objects for insert to authenticated
  with check (
    bucket_id = 'courses'
    and exists (
      select 1 from public.courses c
      where c.id = public.safe_uuid((storage.foldername(name))[1])
        and c.teacher_id = auth.uid()
    )
  );

drop policy if exists course_videos_delete on storage.objects;
create policy course_videos_delete on storage.objects for delete to authenticated
  using (
    bucket_id = 'courses'
    and exists (
      select 1 from public.courses c
      where c.id = public.safe_uuid((storage.foldername(name))[1])
        and c.teacher_id = auth.uid()
    )
  );

-- حفظ الدرس بفيديو ومعاينة --------------------------------------------------
-- النسخة القديمة (٥ بارامترات) بتتشال عشان النداء يبقى unambiguous
drop function if exists public.save_course_lesson(uuid, uuid, text, text, integer);

create or replace function public.save_course_lesson(
  p_id uuid default null,
  p_course uuid default null,
  p_title text default null,
  p_content text default null,
  p_order integer default 0,
  p_video_path text default null,
  p_is_preview boolean default false
)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_title text := nullif(btrim(coalesce(p_title, '')), '');
  v_video text := nullif(btrim(coalesce(p_video_path, '')), '');
  v_id    uuid;
begin
  if v_title is null then
    raise exception 'title_required';
  end if;

  if p_id is null then
    if not exists (select 1 from public.courses where id = p_course and teacher_id = auth.uid()) then
      raise exception 'course_not_found';
    end if;
    insert into public.course_lessons (course_id, title, content, sort_order, video_path, is_preview)
    values (p_course, v_title, nullif(btrim(coalesce(p_content, '')), ''), coalesce(p_order, 0),
            v_video, coalesce(p_is_preview, false))
    returning id into v_id;
    return v_id;
  end if;

  update public.course_lessons l
     set title = v_title,
         content = nullif(btrim(coalesce(p_content, '')), ''),
         sort_order = coalesce(p_order, l.sort_order),
         video_path = coalesce(v_video, l.video_path),
         is_preview = coalesce(p_is_preview, l.is_preview)
   where l.id = p_id
     and exists (select 1 from public.courses c where c.id = l.course_id and c.teacher_id = auth.uid())
   returning l.id into v_id;

  if v_id is null then
    raise exception 'lesson_not_found';
  end if;
  return v_id;
end;
$$;

grant execute on function public.save_course_lesson(uuid, uuid, text, text, integer, text, boolean) to authenticated;

-- تقدم الطالب ---------------------------------------------------------------
create or replace function public.mark_lesson_progress(p_lesson uuid, p_seconds integer default null, p_completed boolean default false)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid    uuid := auth.uid();
  v_course uuid;
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;

  select course_id into v_course from public.course_lessons where id = p_lesson;
  if v_course is null then
    raise exception 'lesson_not_found';
  end if;

  if not exists (select 1 from public.course_enrollments e
                  where e.course_id = v_course and e.student_id = v_uid) then
    raise exception 'not_enrolled';
  end if;

  insert into public.course_progress (student_id, lesson_id, watched_sec, completed, updated_at)
  values (v_uid, p_lesson, greatest(coalesce(p_seconds, 0), 0), coalesce(p_completed, false), now())
  on conflict (student_id, lesson_id) do update
     set watched_sec = greatest(public.course_progress.watched_sec, excluded.watched_sec),
         completed   = public.course_progress.completed or excluded.completed,
         updated_at  = now();

  return jsonb_build_object(
    'done', (select count(*) from public.course_progress cp
              join public.course_lessons l on l.id = cp.lesson_id
              where cp.student_id = v_uid and l.course_id = v_course and cp.completed),
    'total', (select count(*) from public.course_lessons where course_id = v_course)
  );
end;
$$;

grant execute on function public.mark_lesson_progress(uuid, integer, boolean) to authenticated;

-- تفاصيل الكورس: فيديو + معاينة + تقدم ---------------------------------------
create or replace function public.course_details(p_course uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid      uuid := auth.uid();
  v_course   public.courses;
  v_owner    boolean;
  v_enrolled boolean;
  v_full     boolean;
  v_lessons  jsonb;
begin
  select * into v_course from public.courses where id = p_course;
  if v_course.id is null then
    raise exception 'course_not_found';
  end if;

  v_owner := v_course.teacher_id = v_uid;
  v_enrolled := exists (select 1 from public.course_enrollments e
                         where e.course_id = p_course and e.student_id = v_uid);
  v_full := v_owner or v_enrolled or public.is_manager();

  if not v_full and not v_course.is_published then
    raise exception 'course_not_found';
  end if;

  select coalesce(jsonb_agg(row_to_json(l) order by l."sortOrder"), '[]'::jsonb)
    into v_lessons
  from (
    select cl.id, cl.title,
           case when v_full or cl.is_preview then coalesce(cl.content, '') else null end as content,
           case when v_full or cl.is_preview then coalesce(cl.video_path, '') else '' end as "videoPath",
           cl.is_preview as "isPreview",
           cl.sort_order as "sortOrder",
           coalesce((select cp.completed from public.course_progress cp
                      where cp.lesson_id = cl.id and cp.student_id = v_uid), false) as completed,
           coalesce((select cp.watched_sec from public.course_progress cp
                      where cp.lesson_id = cl.id and cp.student_id = v_uid), 0) as "watchedSec"
    from public.course_lessons cl
    where cl.course_id = p_course
  ) l;

  return jsonb_build_object(
    'id', v_course.id,
    'title', v_course.title,
    'description', coalesce(v_course.description, ''),
    'coverPath', coalesce(v_course.cover_path, ''),
    'price', v_course.price,
    'isPublished', v_course.is_published,
    'teacherId', v_course.teacher_id,
    'teacherName', (select coalesce(nullif(full_name, ''), username, 'معلم')
                      from public.profiles where id = v_course.teacher_id),
    'lessons', v_lessons,
    'enrolled', v_enrolled,
    'isOwner', v_owner,
    'locked', not v_full,
    'progress', jsonb_build_object(
      'done', (select count(*) from public.course_progress cp
                join public.course_lessons l2 on l2.id = cp.lesson_id
                where cp.student_id = v_uid and l2.course_id = p_course and cp.completed),
      'total', (select count(*) from public.course_lessons where course_id = p_course)
    ),
    'myPurchase', (
      select jsonb_build_object('id', pm.id, 'status', pm.status, 'amount', pm.amount,
                                'submittedAt', pm.submitted_at, 'note', pm.decision_note)
      from public.payments pm
      where pm.course_id = p_course and pm.student_id = v_uid
      order by pm.submitted_at desc
      limit 1)
  );
end;
$$;

grant execute on function public.course_details(uuid) to authenticated;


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


-- ---------------------------------------------------------------------------
-- 28) المرحلة 9: السبورة التفاعلية
--
--  المعلم بيفتح السبورة في صفحة الفصل، بيرسم/بيكتب/يضيف صور على صفحات
--  متعددة، وكل صفحة بتتحفظ في قاعدة البيانات (عناصرها JSON) وكمان كصورة
--  في التخزين (bucket اسمه whiteboards، خاص).
--  الطالب بيشوف نفس الصفحات في وضع المشاهدة بس (مفيش تعديل).
-- ---------------------------------------------------------------------------
set check_function_bodies = off;

create table if not exists public.whiteboard_pages (
  id         uuid primary key default gen_random_uuid(),
  class_id   uuid not null references public.classes (id) on delete cascade,
  teacher_id uuid not null references public.profiles (id) on delete cascade,
  page_no    integer not null default 1,
  title      text,
  data       jsonb not null default '{}'::jsonb,
  image_path text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (class_id, page_no)
);

create index if not exists whiteboard_pages_class_idx on public.whiteboard_pages (class_id, page_no);

alter table public.whiteboard_pages enable row level security;

drop policy if exists whiteboard_pages_read on public.whiteboard_pages;
create policy whiteboard_pages_read on public.whiteboard_pages for select to authenticated
  using (public.is_class_member(class_id));

grant select on public.whiteboard_pages to authenticated;

-- bucket صور السبورة ---------------------------------------------------------
insert into storage.buckets (id, name, public)
values ('whiteboards', 'whiteboards', false)
on conflict (id) do nothing;

drop policy if exists whiteboard_read on storage.objects;
create policy whiteboard_read on storage.objects for select to authenticated
  using (
    bucket_id = 'whiteboards'
    and public.is_class_member(public.safe_uuid((storage.foldername(name))[1]))
  );

drop policy if exists whiteboard_write on storage.objects;
create policy whiteboard_write on storage.objects for insert to authenticated
  with check (
    bucket_id = 'whiteboards'
    and public.is_class_teacher(public.safe_uuid((storage.foldername(name))[1]))
    and (storage.foldername(name))[2] = auth.uid()::text
  );

drop policy if exists whiteboard_delete on storage.objects;
create policy whiteboard_delete on storage.objects for delete to authenticated
  using (
    bucket_id = 'whiteboards'
    and public.is_class_teacher(public.safe_uuid((storage.foldername(name))[1]))
  );

-- حفظ صفحة سبورة (إنشاء أو تحديث) — للمعلم بس
create or replace function public.save_whiteboard_page(
  p_class    uuid,
  p_page_no  integer,
  p_title    text,
  p_data     jsonb,
  p_image_path text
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
  if p_page_no is null or p_page_no < 1 then
    raise exception 'invalid_page';
  end if;

  insert into public.whiteboard_pages (class_id, teacher_id, page_no, title, data, image_path)
  values (p_class, v_uid, p_page_no, nullif(btrim(coalesce(p_title, '')), ''),
          coalesce(p_data, '{}'::jsonb), nullif(btrim(coalesce(p_image_path, '')), ''))
  on conflict (class_id, page_no) do update
     set title      = excluded.title,
         data       = excluded.data,
         image_path = coalesce(excluded.image_path, public.whiteboard_pages.image_path),
         updated_at = now()
  returning id into v_id;

  return jsonb_build_object('id', v_id, 'pageNo', p_page_no, 'updatedAt', now());
end;
$$;

grant execute on function public.save_whiteboard_page(uuid, integer, text, jsonb, text) to authenticated;

-- قائمة صفحات السبورة لفصل (المعلم والطلاب)
create or replace function public.whiteboard_pages(p_class uuid)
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
    'pages', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', w.id,
               'pageNo', w.page_no,
               'title', w.title,
               'data', w.data,
               'imagePath', w.image_path,
               'updatedAt', w.updated_at
             ) order by w.page_no)
        from public.whiteboard_pages w
       where w.class_id = p_class
    ), '[]'::jsonb)
  );
end;
$$;

grant execute on function public.whiteboard_pages(uuid) to authenticated;

-- حذف صفحة — للمعلم بس
create or replace function public.delete_whiteboard_page(p_id uuid)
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

  select class_id into v_class from public.whiteboard_pages where id = p_id;
  if v_class is null then
    raise exception 'page_not_found';
  end if;
  if not public.is_class_teacher(v_class) then
    raise exception 'not_teacher';
  end if;

  delete from public.whiteboard_pages where id = p_id;
  return jsonb_build_object('deleted', true);
end;
$$;

grant execute on function public.delete_whiteboard_page(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 29) ملخص اشتراكات الطالب: فصوله + طلبات الانضمام اللي لسه معلقة
--     (الاشتراكات مع المعلمين بتيجي من my_teacher_subscriptions)
-- ---------------------------------------------------------------------------
create or replace function public.my_class_memberships()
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

  return jsonb_build_object(
    'member', coalesce((
      select jsonb_agg(jsonb_build_object(
               'classId', c.id,
               'className', c.name,
               'gradeLevel', c.grade_level,
               'teacherId', c.teacher_id,
               'teacherName', coalesce(nullif(p.full_name, ''), p.username, 'معلم'),
               'joinedAt', m.joined_at
             ) order by m.joined_at desc)
        from public.class_members m
        join public.classes c on c.id = m.class_id
        join public.profiles p on p.id = c.teacher_id
       where m.student_id = v_uid
    ), '[]'::jsonb),
    'requests', coalesce((
      select jsonb_agg(jsonb_build_object(
               'classId', c.id,
               'className', c.name,
               'gradeLevel', c.grade_level,
               'teacherId', c.teacher_id,
               'teacherName', coalesce(nullif(p.full_name, ''), p.username, 'معلم'),
               'requestedAt', r.created_at,
               'status', r.status
             ) order by r.created_at desc)
        from public.join_requests r
        join public.classes c on c.id = r.class_id
        join public.profiles p on p.id = c.teacher_id
       where r.student_id = v_uid
         and r.status <> 'approved'
    ), '[]'::jsonb)
  );
end;
$$;

grant execute on function public.my_class_memberships() to authenticated;

-- ---------------------------------------------------------------------------
-- 30) المرحلة 10: الدردشة اللحظية + الإشعارات + الأصدقاء
--
--  - محادثات فردية (threads) برسايل لحظية عبر Supabase Realtime.
--  - علامة "اتقرأت" (read_at)، ومؤشر "بيكتب…" (chat_typing).
--  - أصدقاء: طلب صداقة بالموافقة/الرفض، وبعد القبول يقدروا يتكلموا.
--  - المعلم↔الطالب: الشات بيفضل مربوط بشرط الاشتراك الساري.
--  - إشعارات بقت ليها لينك (link) وبتحسب غير المقروء.
-- ---------------------------------------------------------------------------
set check_function_bodies = off;

-- الأصدقاء ------------------------------------------------------------------
create table if not exists public.friendships (
  id           uuid primary key default gen_random_uuid(),
  requester_id uuid not null references public.profiles (id) on delete cascade,
  addressee_id uuid not null references public.profiles (id) on delete cascade,
  status       text not null default 'pending',   -- pending | accepted | rejected
  created_at   timestamptz not null default now(),
  decided_at   timestamptz,
  unique (requester_id, addressee_id)
);

create index if not exists friendships_addressee_idx on public.friendships (addressee_id, status);
create index if not exists friendships_requester_idx on public.friendships (requester_id, status);

alter table public.friendships enable row level security;

drop policy if exists friendships_read on public.friendships;
create policy friendships_read on public.friendships for select to authenticated
  using (requester_id = auth.uid() or addressee_id = auth.uid());

grant select on public.friendships to authenticated;

-- المحادثات ------------------------------------------------------------------
create table if not exists public.chat_threads (
  id              uuid primary key default gen_random_uuid(),
  user_a          uuid not null references public.profiles (id) on delete cascade,
  user_b          uuid not null references public.profiles (id) on delete cascade,
  last_message_at timestamptz not null default now(),
  created_at      timestamptz not null default now(),
  unique (user_a, user_b)
);

alter table public.chat_threads enable row level security;

drop policy if exists chat_threads_read on public.chat_threads;
create policy chat_threads_read on public.chat_threads for select to authenticated
  using (user_a = auth.uid() or user_b = auth.uid());

grant select on public.chat_threads to authenticated;

create table if not exists public.chat_messages (
  id         uuid primary key default gen_random_uuid(),
  thread_id  uuid not null references public.chat_threads (id) on delete cascade,
  sender_id  uuid not null references public.profiles (id) on delete cascade,
  body       text not null,
  created_at timestamptz not null default now(),
  read_at    timestamptz
);

create index if not exists chat_messages_thread_idx on public.chat_messages (thread_id, created_at);

alter table public.chat_messages enable row level security;

drop policy if exists chat_messages_read on public.chat_messages;
create policy chat_messages_read on public.chat_messages for select to authenticated
  using (exists (
    select 1 from public.chat_threads t
     where t.id = thread_id and (t.user_a = auth.uid() or t.user_b = auth.uid())
  ));

grant select on public.chat_messages to authenticated;

create table if not exists public.chat_typing (
  thread_id  uuid not null references public.chat_threads (id) on delete cascade,
  user_id    uuid not null references public.profiles (id) on delete cascade,
  updated_at timestamptz not null default now(),
  primary key (thread_id, user_id)
);

alter table public.chat_typing enable row level security;

drop policy if exists chat_typing_read on public.chat_typing;
create policy chat_typing_read on public.chat_typing for select to authenticated
  using (exists (
    select 1 from public.chat_threads t
     where t.id = thread_id and (t.user_a = auth.uid() or t.user_b = auth.uid())
  ));

grant select on public.chat_typing to authenticated;

-- الإشعارات: لينك للانتقال -----------------------------------------------
alter table public.notifications add column if not exists link text;
alter table public.notifications add column if not exists actor_id uuid references public.profiles (id) on delete set null;

-- Realtime --------------------------------------------------------------
do $$
begin
  begin alter publication supabase_realtime add table public.chat_messages; exception when duplicate_object then null; end;
  begin alter publication supabase_realtime add table public.chat_typing; exception when duplicate_object then null; end;
  begin alter publication supabase_realtime add table public.friendships; exception when duplicate_object then null; end;
  begin alter publication supabase_realtime add table public.notifications; exception when duplicate_object then null; end;
end $$;

-- هل مسموح للطرفين يتكلموا؟ ---------------------------------------------
create or replace function public.can_chat_with(p_other uuid)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select
    exists (
      select 1 from public.friendships f
       where f.status = 'accepted'
         and ((f.requester_id = auth.uid() and f.addressee_id = p_other)
           or (f.addressee_id = auth.uid() and f.requester_id = p_other))
    )
    or exists (
      select 1 from public.teacher_subscriptions s
       where s.status = 'active'
         and (s.ends_on is null or s.ends_on >= current_date)
         and ((s.student_id = auth.uid() and s.teacher_id = p_other)
           or (s.teacher_id = auth.uid() and s.student_id = p_other))
    )
    -- v14: المعلم يقدر يفتح محادثة مع أي معلم تاني على المنصة من قايمة المعلمين
    or (
      exists (select 1 from public.profiles p
               where p.id = auth.uid() and p.role = 'teacher' and p.status = 'active')
      and exists (select 1 from public.profiles p2
                   where p2.id = p_other and p2.role = 'teacher' and p2.status = 'active')
    );
$$;

grant execute on function public.can_chat_with(uuid) to authenticated;

-- إضافة صديق بالاسم أو الإيميل ------------------------------------------
create or replace function public.add_friend(p_query text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid    uuid := auth.uid();
  v_target public.profiles;
  v_rev    public.friendships;
  v_id     uuid;
  q        text := lower(btrim(coalesce(p_query, '')));
begin
  if v_uid is null then
    raise exception 'not_signed_in';
  end if;
  if q = '' then
    raise exception 'query_required';
  end if;

  select * into v_target from public.profiles
   where lower(username) = q or lower(email) = q
   limit 1;

  if v_target.id is null then
    raise exception 'user_not_found';
  end if;
  if v_target.id = v_uid then
    raise exception 'cannot_add_self';
  end if;

  if exists (
    select 1 from public.friendships f
     where f.status = 'accepted'
       and ((f.requester_id = v_uid and f.addressee_id = v_target.id)
         or (f.addressee_id = v_uid and f.requester_id = v_target.id))
  ) then
    raise exception 'already_friends';
  end if;

  -- لو هو اللي باعت طلب قبل كده، نعتبره قبول
  select * into v_rev from public.friendships
   where requester_id = v_target.id and addressee_id = v_uid and status = 'pending'
   limit 1;

  if v_rev.id is not null then
    update public.friendships
       set status = 'accepted', decided_at = now()
     where id = v_rev.id;
    insert into public.notifications (recipient_id, sender_id, actor_id, title, body, kind, link)
    values (v_target.id, v_uid, v_uid, 'قبلت طلب الصداقة',
            'بقيتوا أصدقاء — تقدر تبدأ محادثة معاه', 'friend', 'chats.html');
    return jsonb_build_object('status', 'accepted', 'friendId', v_target.id,
                              'name', coalesce(nullif(v_target.full_name, ''), v_target.username));
  end if;

  if exists (
    select 1 from public.friendships f
     where f.requester_id = v_uid and f.addressee_id = v_target.id and f.status = 'pending'
  ) then
    raise exception 'request_pending';
  end if;

  insert into public.friendships (requester_id, addressee_id, status)
  values (v_uid, v_target.id, 'pending')
  on conflict (requester_id, addressee_id) do update set status = 'pending', decided_at = null
  returning id into v_id;

  insert into public.notifications (recipient_id, sender_id, actor_id, title, body, kind, link)
  values (v_target.id, v_uid, v_uid, 'طلب صداقة جديد',
          'افتح قايمة الأصدقاء للموافقة أو الرفض', 'friend_request', 'chats.html');

  return jsonb_build_object('status', 'pending', 'requestId', v_id,
                            'name', coalesce(nullif(v_target.full_name, ''), v_target.username));
end;
$$;

grant execute on function public.add_friend(text) to authenticated;

-- قبول/رفض طلب صداقة -----------------------------------------------------
create or replace function public.decide_friend_request(p_id uuid, p_accept boolean)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_f   public.friendships;
begin
  if v_uid is null then
    raise exception 'not_signed_in';
  end if;

  select * into v_f from public.friendships where id = p_id;
  if v_f.id is null then
    raise exception 'request_not_found';
  end if;
  if v_f.addressee_id <> v_uid then
    raise exception 'not_your_request';
  end if;
  if v_f.status <> 'pending' then
    raise exception 'already_decided';
  end if;

  update public.friendships
     set status = case when p_accept then 'accepted' else 'rejected' end,
         decided_at = now()
   where id = p_id;

  insert into public.notifications (recipient_id, sender_id, actor_id, title, body, kind, link)
  values (v_f.requester_id, v_uid, v_uid,
          case when p_accept then 'تم قبول طلب الصداقة' else 'اترفض طلب الصداقة' end,
          case when p_accept then 'تقدر تبدأ محادثة معاه' else '' end,
          'friend', 'chats.html');

  return jsonb_build_object('status', case when p_accept then 'accepted' else 'rejected' end);
end;
$$;

grant execute on function public.decide_friend_request(uuid, boolean) to authenticated;

-- قايمة الأصدقاء والطلبات ------------------------------------------------
create or replace function public.my_friends()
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

  return jsonb_build_object(
    'friends', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', f.id,
               'userId', case when f.requester_id = v_uid then f.addressee_id else f.requester_id end,
               'name', coalesce(nullif(p.full_name, ''), p.username),
               'username', p.username,
               'role', p.role,
               'since', coalesce(f.decided_at, f.created_at)
             ) order by coalesce(f.decided_at, f.created_at) desc)
        from public.friendships f
        join public.profiles p on p.id = case when f.requester_id = v_uid then f.addressee_id else f.requester_id end
       where f.status = 'accepted' and (f.requester_id = v_uid or f.addressee_id = v_uid)
    ), '[]'::jsonb),
    'incoming', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', f.id,
               'userId', f.requester_id,
               'name', coalesce(nullif(p.full_name, ''), p.username),
               'username', p.username,
               'at', f.created_at
             ) order by f.created_at desc)
        from public.friendships f
        join public.profiles p on p.id = f.requester_id
       where f.addressee_id = v_uid and f.status = 'pending'
    ), '[]'::jsonb),
    'outgoing', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', f.id,
               'userId', f.addressee_id,
               'name', coalesce(nullif(p.full_name, ''), p.username),
               'username', p.username,
               'at', f.created_at
             ) order by f.created_at desc)
        from public.friendships f
        join public.profiles p on p.id = f.addressee_id
       where f.requester_id = v_uid and f.status = 'pending'
    ), '[]'::jsonb)
  );
end;
$$;

grant execute on function public.my_friends() to authenticated;

-- فتح محادثة مع حد -------------------------------------------------------
create or replace function public.open_thread(p_other uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_a   uuid;
  v_b   uuid;
  v_id  uuid;
  v_p   public.profiles;
begin
  if v_uid is null then
    raise exception 'not_signed_in';
  end if;
  if p_other is null or p_other = v_uid then
    raise exception 'cannot_chat_self';
  end if;
  if not public.can_chat_with(p_other) then
    raise exception 'no_chat_permission';
  end if;

  select * into v_p from public.profiles where id = p_other;
  if v_p.id is null then
    raise exception 'user_not_found';
  end if;

  if v_uid < p_other then v_a := v_uid; v_b := p_other; else v_a := p_other; v_b := v_uid; end if;

  insert into public.chat_threads (user_a, user_b)
  values (v_a, v_b)
  on conflict (user_a, user_b) do update set last_message_at = public.chat_threads.last_message_at
  returning id into v_id;

  return jsonb_build_object(
    'threadId', v_id,
    'otherId', p_other,
    'otherName', coalesce(nullif(v_p.full_name, ''), v_p.username),
    'otherRole', v_p.role
  );
end;
$$;

grant execute on function public.open_thread(uuid) to authenticated;

-- قايمة المحادثات --------------------------------------------------------
create or replace function public.my_threads()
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

  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'threadId', t.id,
             'otherId', o.id,
             'otherName', coalesce(nullif(o.full_name, ''), o.username),
             'otherRole', o.role,
             'lastMessage', m.body,
             'lastAt', t.last_message_at,
             'lastMine', m.sender_id = v_uid,
             'unread', coalesce(u.cnt, 0)
           ) order by t.last_message_at desc)
      from public.chat_threads t
      join public.profiles o on o.id = case when t.user_a = v_uid then t.user_b else t.user_a end
      left join lateral (
        select body, sender_id from public.chat_messages
         where thread_id = t.id order by created_at desc limit 1
      ) m on true
      left join lateral (
        select count(*) as cnt from public.chat_messages
         where thread_id = t.id and sender_id <> v_uid and read_at is null
      ) u on true
     where t.user_a = v_uid or t.user_b = v_uid
  ), '[]'::jsonb);
end;
$$;

grant execute on function public.my_threads() to authenticated;

-- رسايل المحادثة (وتعليمها كمقروءة) --------------------------------------
create or replace function public.thread_messages(p_thread uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_ok  boolean;
begin
  if v_uid is null then
    raise exception 'not_signed_in';
  end if;

  select exists (
    select 1 from public.chat_threads t
     where t.id = p_thread and (t.user_a = v_uid or t.user_b = v_uid)
  ) into v_ok;

  if not v_ok then
    raise exception 'thread_not_found';
  end if;

  update public.chat_messages
     set read_at = now()
   where thread_id = p_thread and sender_id <> v_uid and read_at is null;

  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'id', c.id,
             'mine', c.sender_id = v_uid,
             'body', c.body,
             'at', c.created_at,
             'read', c.read_at is not null
           ) order by c.created_at)
      from public.chat_messages c
     where c.thread_id = p_thread
  ), '[]'::jsonb);
end;
$$;

grant execute on function public.thread_messages(uuid) to authenticated;

-- إرسال رسالة ------------------------------------------------------------
create or replace function public.send_chat_message(p_thread uuid, p_body text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid   uuid := auth.uid();
  v_t     public.chat_threads;
  v_other uuid;
  v_id    uuid;
  v_body  text := btrim(coalesce(p_body, ''));
begin
  if v_uid is null then
    raise exception 'not_signed_in';
  end if;
  if v_body = '' then
    raise exception 'message_required';
  end if;
  if length(v_body) > 2000 then
    raise exception 'message_too_long';
  end if;

  select * into v_t from public.chat_threads where id = p_thread;
  if v_t.id is null then
    raise exception 'thread_not_found';
  end if;
  if v_t.user_a <> v_uid and v_t.user_b <> v_uid then
    raise exception 'thread_not_found';
  end if;

  v_other := case when v_t.user_a = v_uid then v_t.user_b else v_t.user_a end;

  if not public.can_chat_with(v_other) then
    raise exception 'no_chat_permission';
  end if;

  insert into public.chat_messages (thread_id, sender_id, body)
  values (p_thread, v_uid, v_body)
  returning id into v_id;

  update public.chat_threads set last_message_at = now() where id = p_thread;

  insert into public.notifications (recipient_id, sender_id, actor_id, title, body, kind, link)
  values (v_other, v_uid, v_uid, 'رسالة جديدة',
          left(v_body, 80), 'message', 'chat.html?with=' || v_uid::text);

  return jsonb_build_object('id', v_id, 'at', now());
end;
$$;

grant execute on function public.send_chat_message(uuid, text) to authenticated;

-- مؤشر "بيكتب…" ---------------------------------------------------------
create or replace function public.set_typing(p_thread uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'not_signed_in';
  end if;
  if not exists (
    select 1 from public.chat_threads t
     where t.id = p_thread and (t.user_a = v_uid or t.user_b = v_uid)
  ) then
    raise exception 'thread_not_found';
  end if;

  insert into public.chat_typing (thread_id, user_id, updated_at)
  values (p_thread, v_uid, now())
  on conflict (thread_id, user_id) do update set updated_at = now();

  return jsonb_build_object('ok', true);
end;
$$;

grant execute on function public.set_typing(uuid) to authenticated;

create or replace function public.thread_typing(p_thread uuid)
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

  return coalesce((
    select jsonb_agg(jsonb_build_object('userId', t.user_id, 'at', t.updated_at))
      from public.chat_typing t
      join public.chat_threads th on th.id = t.thread_id
     where t.thread_id = p_thread
       and t.user_id <> v_uid
       and t.updated_at > now() - interval '8 seconds'
       and (th.user_a = v_uid or th.user_b = v_uid)
  ), '[]'::jsonb);
end;
$$;

grant execute on function public.thread_typing(uuid) to authenticated;

-- عدادات: إشعارات + رسايل غير مقروءة -------------------------------------
create or replace function public.inbox_counts()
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
    return jsonb_build_object('notifications', 0, 'messages', 0);
  end if;

  return jsonb_build_object(
    'notifications', (
      select count(*) from public.notifications
       where recipient_id = v_uid and read_at is null
    ),
    'messages', (
      select count(*) from public.chat_messages c
        join public.chat_threads t on t.id = c.thread_id
       where c.sender_id <> v_uid and c.read_at is null
         and (t.user_a = v_uid or t.user_b = v_uid)
    )
  );
end;
$$;

grant execute on function public.inbox_counts() to authenticated;

-- قايمة الإشعارات --------------------------------------------------------
create or replace function public.notifications_feed(p_limit integer default 20)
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

  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'id', n.id,
             'title', n.title,
             'body', n.body,
             'kind', n.kind,
             'link', n.link,
             'read', n.read_at is not null,
             'at', n.created_at,
             'actorName', coalesce(nullif(p.full_name, ''), p.username)
           ) order by n.created_at desc)
      from (
        select * from public.notifications
         where recipient_id = v_uid
         order by created_at desc
         limit greatest(1, least(coalesce(p_limit, 20), 50))
      ) n
      left join public.profiles p on p.id = n.actor_id
  ), '[]'::jsonb);
end;
$$;

grant execute on function public.notifications_feed(integer) to authenticated;

create or replace function public.mark_notification_read(p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'not_signed_in';
  end if;

  update public.notifications
     set read_at = now()
   where id = p_id and recipient_id = v_uid;

  return jsonb_build_object('ok', true);
end;
$$;

grant execute on function public.mark_notification_read(uuid) to authenticated;

create or replace function public.mark_all_notifications_read()
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_n   integer;
begin
  if v_uid is null then
    raise exception 'not_signed_in';
  end if;

  with upd as (
    update public.notifications
       set read_at = now()
     where recipient_id = v_uid and read_at is null
    returning 1
  )
  select count(*) into v_n from upd;

  return jsonb_build_object('updated', v_n);
end;
$$;

grant execute on function public.mark_all_notifications_read() to authenticated;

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

-- ---------------------------------------------------------------------------
-- 32) المرحلة 12: الاستوديو — قوالب سلايدات جاهزة
--
--  المعلم بيعمل عرض من قالب جاهز (3 قوالب)، بيعدّل النصوص، بيحفظ، وبينشر
--  العرض للفصل. الطالب بيفتح العروض المنشورة ويتنقل بين السلايدات.
-- ---------------------------------------------------------------------------
set check_function_bodies = off;

create table if not exists public.slide_decks (
  id         uuid primary key default gen_random_uuid(),
  class_id   uuid not null references public.classes (id) on delete cascade,
  teacher_id uuid not null references public.profiles (id) on delete cascade,
  title      text not null,
  template   text not null default 'lesson',
  slides     jsonb not null default '[]'::jsonb,
  is_published boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists slide_decks_class_idx on public.slide_decks (class_id, updated_at desc);

alter table public.slide_decks enable row level security;

drop policy if exists slide_decks_read on public.slide_decks;
create policy slide_decks_read on public.slide_decks for select to authenticated
  using (
    public.is_class_teacher(class_id)
    or public.is_manager()
    or (is_published and public.is_class_member(class_id))
  );

grant select on public.slide_decks to authenticated;

-- حفظ عرض (إنشاء أو تحديث) — للمعلم
create or replace function public.save_slide_deck(
  p_class uuid,
  p_id uuid,
  p_title text,
  p_template text,
  p_slides jsonb,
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
  if p_slides is not null and jsonb_typeof(p_slides) <> 'array' then
    raise exception 'invalid_slides';
  end if;

  if p_id is null then
    insert into public.slide_decks (class_id, teacher_id, title, template, slides, is_published)
    values (p_class, v_uid, btrim(p_title), coalesce(nullif(p_template, ''), 'lesson'),
            coalesce(p_slides, '[]'::jsonb), coalesce(p_publish, false))
    returning id into v_id;
  else
    update public.slide_decks
       set title = btrim(p_title),
           template = coalesce(nullif(p_template, ''), template),
           slides = coalesce(p_slides, slides),
           is_published = coalesce(p_publish, is_published),
           updated_at = now()
     where id = p_id and class_id = p_class and teacher_id = v_uid;
    if not found then
      raise exception 'deck_not_found';
    end if;
    v_id := p_id;
  end if;

  return jsonb_build_object('id', v_id);
end;
$$;

grant execute on function public.save_slide_deck(uuid, uuid, text, text, jsonb, boolean) to authenticated;

create or replace function public.delete_slide_deck(p_id uuid)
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

  select class_id into v_class from public.slide_decks where id = p_id;
  if v_class is null then
    raise exception 'deck_not_found';
  end if;
  if not public.is_class_teacher(v_class) then
    raise exception 'not_teacher';
  end if;

  delete from public.slide_decks where id = p_id;
  return jsonb_build_object('deleted', true);
end;
$$;

grant execute on function public.delete_slide_deck(uuid) to authenticated;

-- عروض الفصل: المعلم بيشوف الكل، الطالب بيشوف المنشور بس
create or replace function public.class_decks(p_class uuid)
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
    'decks', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', d.id,
               'title', d.title,
               'template', d.template,
               'isPublished', d.is_published,
               'slidesCount', coalesce(jsonb_array_length(d.slides), 0),
               'slides', d.slides,
               'updatedAt', d.updated_at
             ) order by d.updated_at desc)
        from public.slide_decks d
       where d.class_id = p_class
         and (v_teacher or d.is_published)
    ), '[]'::jsonb)
  );
end;
$$;

grant execute on function public.class_decks(uuid) to authenticated;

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

-- ---------------------------------------------------------------------------
-- 34) المرحلة 14: تصحيح الألعاب في قاعدة البيانات
--
--  الطالب بيبعت إجاباته بس، والقاعدة بتحسب الدرجة من بيانات اللعبة نفسها.
--  مفيش أي طريقة لكتابة درجة من عند العميل، واللعب مرفوض لو اللعبة مش منشورة
--  أو اتحذفت.
-- ---------------------------------------------------------------------------
set check_function_bodies = off;

-- الدالة القديمة (كانت بتاخد الدرجة من العميل) تتشال
drop function if exists public.submit_game_result(uuid, numeric, numeric, jsonb);

create or replace function public.submit_game_answers(p_game uuid, p_answers jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid   uuid := auth.uid();
  v_game  public.games;
  v_items jsonb;
  v_score numeric := 0;
  v_total numeric := 0;
  v_i     integer := 0;
  v_ok    boolean;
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
  if not v_game.is_published then
    raise exception 'game_not_published';
  end if;
  if p_answers is null or jsonb_typeof(p_answers) <> 'array' then
    raise exception 'answers_required';
  end if;

  if v_game.kind = 'mcq' then
    v_items := coalesce(v_game.data->'items', '[]'::jsonb);
    v_total := jsonb_array_length(v_items);
    if jsonb_array_length(p_answers) <> v_total then
      raise exception 'answers_mismatch';
    end if;
    for v_i in 0 .. (v_total::int - 1) loop
      if (p_answers->v_i)::text ~ '^[0-9]+$'
         and (p_answers->>v_i)::int = coalesce((v_items->v_i->>'answer')::int, -1) then
        v_score := v_score + 1;
      end if;
    end loop;

  elsif v_game.kind = 'match' then
    v_items := coalesce(v_game.data->'pairs', '[]'::jsonb);
    v_total := jsonb_array_length(v_items);
    if jsonb_array_length(p_answers) <> v_total then
      raise exception 'answers_mismatch';
    end if;
    -- الإجابة: مصفوفة فيها لكل طرف أول رقم الطرف التاني اللي اختاره
    for v_i in 0 .. (v_total::int - 1) loop
      if (p_answers->>v_i)::int = v_i then
        v_score := v_score + 1;
      end if;
    end loop;

  elsif v_game.kind = 'order' then
    v_items := coalesce(v_game.data->'items', '[]'::jsonb);
    v_total := jsonb_array_length(v_items);
    if jsonb_array_length(p_answers) <> v_total then
      raise exception 'answers_mismatch';
    end if;
    -- الإجابة: ترتيب العناصر اللي اختاره (أرقام العناصر الأصلية)
    for v_i in 0 .. (v_total::int - 1) loop
      if (p_answers->>v_i)::int = v_i then
        v_score := v_score + 1;
      end if;
    end loop;

  else
    raise exception 'invalid_kind';
  end if;

  insert into public.game_results (game_id, student_id, score, total, detail)
  values (p_game, v_uid, v_score, v_total, jsonb_build_object('answers', p_answers))
  returning id into v_id;

  return jsonb_build_object('id', v_id, 'score', v_score, 'total', v_total);
end;
$$;

grant execute on function public.submit_game_answers(uuid, jsonb) to authenticated;

-- إرجاع الإعداد الافتراضي بعد ما خلصنا
set check_function_bodies = on;

-- v12 QA: حالة قراءة مستقلة لكل طالب في إشعارات الفصل، من غير تغيير قراءة باقي الطلاب.

create table if not exists public.notification_receipts (
  notification_id uuid not null references public.notifications(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  read_at timestamptz not null default now(),
  primary key (notification_id, user_id)
);
alter table public.notification_receipts enable row level security;
revoke all on public.notification_receipts from public, anon, authenticated;
create index if not exists notification_receipts_user_idx on public.notification_receipts(user_id, notification_id);
create index if not exists class_members_student_class_idx on public.class_members(student_id, class_id);
create index if not exists notifications_class_unaddressed_idx on public.notifications(class_id, created_at desc)
  where recipient_id is null and class_id is not null;

-- Private helper: include direct inbox items and class notices for this student only.
create or replace function public.notification_inbox_rows(p_user uuid)
returns table (id uuid, title text, body text, kind text, link text, created_at timestamptz, read_at timestamptz, actor_id uuid, broadcast boolean)
language sql stable security definer
set search_path = public, pg_temp
as $$
  select n.id, n.title, n.body, n.kind, n.link, n.created_at, n.read_at,
         coalesce(n.actor_id, n.sender_id), false
    from public.notifications n
   where n.recipient_id = p_user
  union all
  select n.id, n.title, n.body, n.kind, n.link, n.created_at, nr.read_at,
         coalesce(n.actor_id, n.sender_id), true
    from public.class_members cm
    join public.notifications n on n.class_id = cm.class_id and n.recipient_id is null
    left join public.notification_receipts nr on nr.notification_id = n.id and nr.user_id = p_user
   where cm.student_id = p_user and n.sender_id is distinct from p_user;
$$;
revoke all on function public.notification_inbox_rows(uuid) from public, anon, authenticated;

create or replace function public.inbox_counts()
returns jsonb
language plpgsql stable security definer
set search_path = public, pg_temp
as $$
declare v_uid uuid := auth.uid();
begin
  if v_uid is null then return jsonb_build_object('notifications', 0, 'messages', 0); end if;
  return jsonb_build_object('notifications', (
    select count(*) from public.notification_inbox_rows(v_uid) i where i.read_at is null
  ), 'messages', (
    select count(*) from public.chat_messages c join public.chat_threads t on t.id = c.thread_id
     where c.sender_id <> v_uid and c.read_at is null and (t.user_a = v_uid or t.user_b = v_uid)
  ));
end;
$$;

create or replace function public.notifications_feed(p_limit integer default 20)
returns jsonb
language plpgsql stable security definer
set search_path = public, pg_temp
as $$
declare v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception 'not_signed_in'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object(
    'id', i.id, 'title', i.title, 'body', i.body, 'kind', i.kind, 'link', i.link,
    'read', i.read_at is not null, 'readAt', i.read_at, 'at', i.created_at,
    'actorName', coalesce(nullif(p.full_name, ''), p.username)
  ) order by i.created_at desc, i.id)
    from (select * from public.notification_inbox_rows(v_uid)
      order by created_at desc, id limit greatest(1, least(coalesce(p_limit, 20), 50))) i
    left join public.profiles p on p.id = i.actor_id), '[]'::jsonb);
end;
$$;

-- Distinct endpoint allows the deployed client to keep the old out-of-box behavior until v12 is installed.
create or replace function public.student_notifications_v12(p_limit integer default 30)
returns jsonb
language sql stable security invoker
set search_path = public, pg_temp
as $$ select public.notifications_feed(p_limit); $$;
revoke execute on function public.student_notifications_v12(integer) from public, anon;
grant execute on function public.student_notifications_v12(integer) to authenticated;

create or replace function public.mark_notification_read(p_id uuid)
returns jsonb
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare v_uid uuid := auth.uid(); v_broadcast boolean;
begin
  if v_uid is null then raise exception 'not_signed_in'; end if;
  select i.broadcast into v_broadcast from public.notification_inbox_rows(v_uid) i where i.id = p_id;
  if not found then raise exception 'notification_not_found'; end if;
  if v_broadcast then
    insert into public.notification_receipts(notification_id, user_id) values (p_id, v_uid)
    on conflict (notification_id, user_id) do nothing;
  else
    update public.notifications set read_at = coalesce(read_at, now()) where id = p_id and recipient_id = v_uid;
  end if;
  return jsonb_build_object('ok', true);
end;
$$;

create or replace function public.mark_all_notifications_read()
returns jsonb
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare v_uid uuid := auth.uid(); v_direct integer; v_class integer;
begin
  if v_uid is null then raise exception 'not_signed_in'; end if;
  update public.notifications set read_at = now() where recipient_id = v_uid and read_at is null;
  get diagnostics v_direct = row_count;
  insert into public.notification_receipts(notification_id, user_id)
  select i.id, v_uid from public.notification_inbox_rows(v_uid) i where i.broadcast and i.read_at is null
  on conflict (notification_id, user_id) do nothing;
  get diagnostics v_class = row_count;
  return jsonb_build_object('updated', v_direct + v_class);
end;
$$;

grant execute on function public.inbox_counts() to authenticated;
revoke execute on function public.notifications_feed(integer), public.mark_notification_read(uuid), public.mark_all_notifications_read() from public, anon;
grant execute on function public.notifications_feed(integer), public.mark_notification_read(uuid), public.mark_all_notifications_read() to authenticated;


commit;

-- ===========================================================================
-- v13 — فصول الطالب: الرمز، الفصل المجاني/المدفوع، وتقييد المحتوى في القاعدة
-- ===========================================================================

-- 1) الفصل المجاني -----------------------------------------------------------
alter table public.classes add column if not exists is_free boolean;

update public.classes c
   set is_free = not exists (
     select 1 from public.teacher_profiles tp
      where tp.teacher_id = c.teacher_id and coalesce(tp.content_price, 0) > 0
   )
 where c.is_free is null;

create or replace function public.classes_is_free_default()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if new.is_free is null then
    select not coalesce(tp.content_price, 0) > 0 into new.is_free
      from public.teacher_profiles tp where tp.teacher_id = new.teacher_id;
    if new.is_free is null then new.is_free := true; end if;
  end if;
  return new;
end $$;

drop trigger if exists classes_is_free_default on public.classes;
create trigger classes_is_free_default before insert on public.classes
  for each row execute function public.classes_is_free_default();

-- 2) رمز الفصل في جدول منفصل — الطالب ما يقدرش يقراه -------------------------
create table if not exists public.class_invite_codes (
  class_id   uuid primary key references public.classes (id) on delete cascade,
  code       text not null unique,
  created_at timestamptz not null default now()
);

do $$ begin
  if exists (select 1 from information_schema.columns
              where table_schema = 'public' and table_name = 'classes' and column_name = 'invite_code') then
    insert into public.class_invite_codes (class_id, code)
    select c.id, upper(c.invite_code) from public.classes c
     where c.invite_code is not null and btrim(c.invite_code) <> ''
    on conflict (class_id) do nothing;
  end if;
end $$;

alter table public.classes drop column if exists invite_code;

alter table public.class_invite_codes enable row level security;
revoke all on public.class_invite_codes from authenticated;
grant select on public.class_invite_codes to authenticated;

drop policy if exists class_invite_codes_select on public.class_invite_codes;
create policy class_invite_codes_select on public.class_invite_codes for select to authenticated
  using (public.is_class_teacher(class_id) or public.is_manager());

create or replace function public.class_invite_codes_generate()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_try int := 0;
begin
  loop
    begin
      insert into public.class_invite_codes (class_id, code)
      values (new.id, public.gen_invite_code())
      on conflict (class_id) do nothing;
      exit;
    exception when unique_violation then
      -- الرمز العشوائي اتكرر مع فصل تاني: نجرب تاني بدل ما إنشاء الفصل يفشل
      v_try := v_try + 1;
      if v_try >= 6 then raise; end if;
    end;
  end loop;
  return new;
end $$;

drop trigger if exists class_invite_codes_generate on public.classes;
create trigger class_invite_codes_generate after insert on public.classes
  for each row execute function public.class_invite_codes_generate();

-- رمز الفصل لصاحبه أو للمدير بس
create or replace function public.my_class_codes()
returns table (class_id uuid, code text)
language sql stable security definer set search_path = public, pg_temp as $$
  select k.class_id, k.code
    from public.class_invite_codes k
   where public.is_class_teacher(k.class_id) or public.is_manager();
$$;
grant execute on function public.my_class_codes() to authenticated;

-- 3) منح وصول مجاني مربوط بالفصل --------------------------------------------
create table if not exists public.class_access_grants (
  class_id   uuid not null references public.classes (id) on delete cascade,
  student_id uuid not null references public.profiles (id) on delete cascade,
  source     text not null default 'free_class' check (source in ('free_class', 'code', 'manager')),
  granted_at timestamptz not null default now(),
  expires_at timestamptz,
  primary key (class_id, student_id)
);

alter table public.class_access_grants enable row level security;
grant select on public.class_access_grants to authenticated;

drop policy if exists class_access_grants_select on public.class_access_grants;
create policy class_access_grants_select on public.class_access_grants for select to authenticated
  using (student_id = auth.uid() or public.is_class_teacher(class_id) or public.is_manager());

-- هل الطالب عنده وصول ساري لمحتوى الفصل ده؟
create or replace function public.student_has_class_access(p_class uuid, p_student uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from public.class_access_grants g
                  where g.class_id = p_class and g.student_id = p_student
                    and (g.expires_at is null or g.expires_at > now()))
      or public.student_has_live_subscription(p_class, p_student);
$$;
grant execute on function public.student_has_class_access(uuid, uuid) to authenticated;

-- هل المستخدم الحالي يقدر يفتح محتوى الفصل؟ (مدير ممنوع — بيدير بس)
create or replace function public.can_access_class_content(p_class uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select case
    when auth.uid() is null then false
    when public.is_class_teacher(p_class) then true
    when not coalesce((select c.is_active from public.classes c where c.id = p_class), false) then false
    when public.is_class_member(p_class)
         and (coalesce((select c.is_free from public.classes c where c.id = p_class), false)
              or public.student_has_class_access(p_class, auth.uid())) then true
    else false
  end;
$$;
grant execute on function public.can_access_class_content(uuid) to authenticated;

-- 4) الانضمام بالرمز --------------------------------------------------------
create table if not exists public.class_join_attempts (
  id         bigserial primary key,
  student_id uuid not null references public.profiles (id) on delete cascade,
  class_id   uuid references public.classes (id) on delete set null,
  ok         boolean not null default false,
  at         timestamptz not null default now()
);
create index if not exists class_join_attempts_student_idx on public.class_join_attempts (student_id, at desc);
alter table public.class_join_attempts enable row level security;

create or replace function public.join_class_by_code(p_code text)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid    uuid := auth.uid();
  v_code   text := upper(btrim(coalesce(p_code, '')));
  v_class  public.classes;
  v_failed int;
  v_needs  boolean;
begin
  if v_uid is null then
    return jsonb_build_object('ok', false, 'error', 'auth', 'message', 'لازم تسجل دخول الأول');
  end if;

  -- المحاولات الفاشلة بتتسجل، فالدالة بترجع حالة بدل ما ترمي استثناء (الاستثناء بيرجّع السجل)
  select count(*) into v_failed from public.class_join_attempts a
   where a.student_id = v_uid and a.ok = false and a.at > now() - interval '1 hour';
  if v_failed >= 8 then
    return jsonb_build_object('ok', false, 'error', 'rate_limited',
                              'message', 'محاولات كتير، استنى شوية وجرب تاني');
  end if;

  if v_code = '' then
    insert into public.class_join_attempts (student_id, ok) values (v_uid, false);
    return jsonb_build_object('ok', false, 'error', 'wrong_code', 'message', 'الرمز غلط');
  end if;

  select c.* into v_class from public.classes c
    join public.class_invite_codes k on k.class_id = c.id
   where k.code = v_code;
  if v_class.id is null then
    insert into public.class_join_attempts (student_id, ok) values (v_uid, false);
    return jsonb_build_object('ok', false, 'error', 'wrong_code', 'message', 'الرمز غلط');
  end if;
  if not coalesce(v_class.is_active, false) then
    insert into public.class_join_attempts (student_id, class_id, ok) values (v_uid, v_class.id, false);
    return jsonb_build_object('ok', false, 'error', 'closed', 'message', 'الفصل مغلق الآن');
  end if;

  insert into public.class_members (class_id, student_id) values (v_class.id, v_uid)
  on conflict do nothing;

  if coalesce(v_class.is_free, false) then
    insert into public.class_access_grants (class_id, student_id, source)
    values (v_class.id, v_uid, 'free_class')
    on conflict (class_id, student_id) do update set expires_at = null;
  end if;

  insert into public.class_join_attempts (student_id, class_id, ok) values (v_uid, v_class.id, true);

  v_needs := not coalesce(v_class.is_free, false)
             and not public.student_has_class_access(v_class.id, v_uid);
  return jsonb_build_object(
    'ok', true, 'class_id', v_class.id, 'name', v_class.name,
    'is_free', coalesce(v_class.is_free, false), 'needs_subscription', v_needs,
    'message', case when v_needs then 'محتاج تشترك الأول' else 'تم الانضمام' end);
end $$;
grant execute on function public.join_class_by_code(text) to authenticated;

-- 5) دليل الفصول المتاحة (بدون الرمز) --------------------------------------
create or replace function public.list_class_directory()
returns table (id uuid, name text, grade_level text, teacher_id uuid, teacher_name text,
               is_free boolean, is_active boolean, members_count bigint, joined boolean,
               has_access boolean)
language sql stable security definer set search_path = public, pg_temp as $$
  select c.id, c.name, c.grade_level, c.teacher_id, p.full_name,
         coalesce(c.is_free, false), coalesce(c.is_active, false),
         (select count(*) from public.class_members m where m.class_id = c.id),
         exists (select 1 from public.class_members m2
                  where m2.class_id = c.id and m2.student_id = auth.uid()),
         coalesce(c.is_free, false)
           or public.student_has_class_access(c.id, auth.uid())
    from public.classes c
    left join public.profiles p on p.id = c.teacher_id
   where coalesce(c.is_active, false);
$$;
grant execute on function public.list_class_directory() to authenticated;

-- 6) استبدال سياسات المحتوى لتشترط العضوية + الوصول -------------------------
drop policy if exists units_select on public.units;
create policy units_select on public.units for select to authenticated
  using (public.is_class_teacher(class_id) or public.can_access_class_content(class_id));

drop policy if exists lessons_select on public.lessons;
create policy lessons_select on public.lessons for select to authenticated
  using (public.is_class_teacher(class_id)
         or (is_published and public.can_access_class_content(class_id)));

drop policy if exists materials_select on public.materials;
create policy materials_select on public.materials for select to authenticated
  using (public.is_class_teacher(class_id) or public.can_access_class_content(class_id));

drop policy if exists exams_select on public.exams;
create policy exams_select on public.exams for select to authenticated
  using (public.is_class_teacher(class_id)
         or (is_published and public.can_access_class_content(class_id)));

drop policy if exists exam_questions_select on public.exam_questions;
create policy exam_questions_select on public.exam_questions for select to authenticated
  using (exists (
    select 1 from public.exams e where e.id = exam_id
      and (public.is_class_teacher(e.class_id)
           or (e.is_published and public.can_access_class_content(e.class_id)))
  ));

drop policy if exists assignments_select on public.assignments;
create policy assignments_select on public.assignments for select to authenticated
  using (public.is_class_teacher(class_id) or public.can_access_class_content(class_id));

drop policy if exists submissions_insert on public.assignment_submissions;
create policy submissions_insert on public.assignment_submissions for insert to authenticated
  with check (
    student_id = auth.uid()
    and exists (select 1 from public.assignments a
                where a.id = assignment_id and public.can_access_class_content(a.class_id))
  );

drop policy if exists live_sessions_read on public.live_sessions;
create policy live_sessions_read on public.live_sessions for select to authenticated
  using (public.can_access_class_content(class_id));

drop policy if exists whiteboard_pages_read on public.whiteboard_pages;
create policy whiteboard_pages_read on public.whiteboard_pages for select to authenticated
  using (public.can_access_class_content(class_id));

drop policy if exists slide_decks_read on public.slide_decks;
create policy slide_decks_read on public.slide_decks for select to authenticated
  using (public.is_class_teacher(class_id)
         or (is_published and public.can_access_class_content(class_id)));

drop policy if exists games_read on public.games;
create policy games_read on public.games for select to authenticated
  using (public.is_class_teacher(class_id)
         or (is_published and public.can_access_class_content(class_id)));

-- 7) إغلاق الفصل ينهي المنح ------------------------------------------------
create or replace function public.classes_close_grants()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if coalesce(old.is_active, true) and not coalesce(new.is_active, true) then
    update public.class_access_grants g set expires_at = now()
     where g.class_id = new.id and (g.expires_at is null or g.expires_at > now());
  end if;
  return new;
end $$;

drop trigger if exists classes_close_grants on public.classes;
create trigger classes_close_grants after update of is_active on public.classes
  for each row execute function public.classes_close_grants();

-- 8) التخزين: نفس شرط الوصول على الملفات (مرفقات، سبورة، تسليم واجبات) -------
drop policy if exists materials_objects_read on storage.objects;
create policy materials_objects_read on storage.objects for select to authenticated
  using (
    bucket_id = 'materials'
    and public.can_access_class_content(public.safe_uuid((storage.foldername(name))[1]))
  );

drop policy if exists whiteboard_read on storage.objects;
create policy whiteboard_read on storage.objects for select to authenticated
  using (
    bucket_id = 'whiteboards'
    and public.can_access_class_content(public.safe_uuid((storage.foldername(name))[1]))
  );

drop policy if exists submissions_objects_insert on storage.objects;
create policy submissions_objects_insert on storage.objects for insert to authenticated
  with check (
    bucket_id = 'submissions'
    and public.can_access_class_content(public.safe_uuid((storage.foldername(name))[1]))
    and (storage.foldername(name))[2] = auth.uid()::text
  );

-- ===========================================================================
-- v14 — المعلم يختار من قايمة معلمين بدل طلبات الصداقة
-- ===========================================================================
create or replace function public.can_chat_with(p_other uuid)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select
    exists (
      select 1 from public.friendships f
       where f.status = 'accepted'
         and ((f.requester_id = auth.uid() and f.addressee_id = p_other)
           or (f.addressee_id = auth.uid() and f.requester_id = p_other))
    )
    or exists (
      select 1 from public.teacher_subscriptions s
       where s.status = 'active'
         and (s.ends_on is null or s.ends_on >= current_date)
         and ((s.student_id = auth.uid() and s.teacher_id = p_other)
           or (s.teacher_id = auth.uid() and s.student_id = p_other))
    )
    -- v14: المعلم يقدر يفتح محادثة مع أي معلم تاني على المنصة من قايمة المعلمين
    or (
      exists (select 1 from public.profiles p
               where p.id = auth.uid() and p.role = 'teacher' and p.status = 'active')
      and exists (select 1 from public.profiles p2
                   where p2.id = p_other and p2.role = 'teacher' and p2.status = 'active')
    );
$$;

-- قايمة معلمين المنصة (للمعلم بس) — الاسم والتخصص وهل فيه محادثة مفتوحة
create or replace function public.list_platform_teachers(p_query text default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_q   text := lower(btrim(coalesce(p_query, '')));
  v_out jsonb;
begin
  if v_uid is null then
    return '[]'::jsonb;
  end if;
  if not exists (select 1 from public.profiles p
                  where p.id = v_uid and p.role = 'teacher' and p.status = 'active') then
    return '[]'::jsonb;
  end if;

  select coalesce(jsonb_agg(row order by name), '[]'::jsonb) into v_out
    from (
      select jsonb_build_object(
               'id', p.id,
               'name', coalesce(nullif(p.full_name, ''), p.username),
               'username', p.username,
               'specialization', coalesce(p.specialization, ''),
               'headline', coalesce(tp.headline, ''),
               'hasThread', exists (
                 select 1 from public.chat_threads t
                  where t.user_a = least(v_uid, p.id) and t.user_b = greatest(v_uid, p.id))
             ) as row,
             coalesce(nullif(p.full_name, ''), p.username) as name
        from public.profiles p
        left join public.teacher_profiles tp on tp.teacher_id = p.id
       where p.role = 'teacher' and p.status = 'active' and p.id <> v_uid
         and (v_q = ''
              or lower(coalesce(p.full_name, '')) like '%' || v_q || '%'
              or lower(p.username) like '%' || v_q || '%'
              or lower(coalesce(p.specialization, '')) like '%' || v_q || '%')
    ) s;

  return coalesce(v_out, '[]'::jsonb);
end $$;

grant execute on function public.list_platform_teachers(text) to authenticated;

-- v14: المعلم ما بيشتركش وما بينضمش بكود — يشوف بس الفصول اللي بيدرّسها
create or replace function public.list_class_directory()
returns table (id uuid, name text, grade_level text, teacher_id uuid, teacher_name text,
               is_free boolean, is_active boolean, members_count bigint, joined boolean,
               has_access boolean)
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    return;
  end if;
  -- المعلم عنده لوحته الخاصة؛ دليل الاشتراك للطلاب بس
  if exists (select 1 from public.profiles p
              where p.id = v_uid and p.role = 'teacher') then
    return;
  end if;
  return query
    select c.id, c.name, c.grade_level, c.teacher_id, p.full_name,
           coalesce(c.is_free, false), coalesce(c.is_active, false),
           (select count(*) from public.class_members m where m.class_id = c.id),
           exists (select 1 from public.class_members m2
                    where m2.class_id = c.id and m2.student_id = v_uid),
           coalesce(c.is_free, false) or public.student_has_class_access(c.id, v_uid)
      from public.classes c
      left join public.profiles p on p.id = c.teacher_id
     where coalesce(c.is_active, false);
end $$;

grant execute on function public.list_class_directory() to authenticated;

create or replace function public.join_class_by_code(p_code text)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid    uuid := auth.uid();
  v_code   text := upper(btrim(coalesce(p_code, '')));
  v_class  public.classes;
  v_failed int;
  v_needs  boolean;
begin
  if v_uid is null then
    return jsonb_build_object('ok', false, 'error', 'auth', 'message', 'لازم تسجل دخول الأول');
  end if;

  -- المعلم ما بينضمش لفصل بكود: فصوله هي اللي بيدرّسها
  if exists (select 1 from public.profiles p
              where p.id = v_uid and p.role = 'teacher') then
    return jsonb_build_object('ok', false, 'error', 'teacher_no_join',
                              'message', 'المعلم ما بينضمش بكود — فصولك هي اللي بتدرّسها');
  end if;

  select count(*) into v_failed from public.class_join_attempts a
   where a.student_id = v_uid and a.ok = false and a.at > now() - interval '1 hour';
  if v_failed >= 8 then
    return jsonb_build_object('ok', false, 'error', 'rate_limited',
                              'message', 'محاولات كتير، استنى شوية وجرب تاني');
  end if;

  if v_code = '' then
    insert into public.class_join_attempts (student_id, ok) values (v_uid, false);
    return jsonb_build_object('ok', false, 'error', 'wrong_code', 'message', 'الرمز غلط');
  end if;

  select c.* into v_class from public.classes c
    join public.class_invite_codes k on k.class_id = c.id
   where k.code = v_code;
  if v_class.id is null then
    insert into public.class_join_attempts (student_id, ok) values (v_uid, false);
    return jsonb_build_object('ok', false, 'error', 'wrong_code', 'message', 'الرمز غلط');
  end if;
  if not coalesce(v_class.is_active, false) then
    insert into public.class_join_attempts (student_id, class_id, ok) values (v_uid, v_class.id, false);
    return jsonb_build_object('ok', false, 'error', 'closed', 'message', 'الفصل مغلق الآن');
  end if;

  insert into public.class_members (class_id, student_id) values (v_class.id, v_uid)
  on conflict do nothing;

  if coalesce(v_class.is_free, false) then
    insert into public.class_access_grants (class_id, student_id, source)
    values (v_class.id, v_uid, 'free_class')
    on conflict (class_id, student_id) do update set expires_at = null;
  end if;

  insert into public.class_join_attempts (student_id, class_id, ok) values (v_uid, v_class.id, true);

  v_needs := not coalesce(v_class.is_free, false)
             and not public.student_has_class_access(v_class.id, v_uid);
  return jsonb_build_object(
    'ok', true, 'class_id', v_class.id, 'name', v_class.name,
    'is_free', coalesce(v_class.is_free, false), 'needs_subscription', v_needs,
    'message', case when v_needs then 'محتاج تشترك الأول' else 'تم الانضمام' end);
end $$;

grant execute on function public.join_class_by_code(text) to authenticated;
