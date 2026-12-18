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
