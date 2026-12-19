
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
