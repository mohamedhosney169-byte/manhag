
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
