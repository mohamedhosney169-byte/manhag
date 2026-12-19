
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
