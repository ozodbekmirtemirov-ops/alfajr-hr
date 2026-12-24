-- =====================================================================
-- ALFAJR · ОТДЕЛ МАРКЕТИНГА (mk_*)
-- Instagram-аналитика, залетевшие видео, отзывы (комментарии), задачи, контент-план, блогеры.
-- Отдельные таблицы, на HR/Продажи/Diplomat не влияет. Повторный запуск безопасен.
-- =====================================================================

-- ---------- команда ----------
create table if not exists public.mk_members(
  employee_id uuid primary key references public.hr_profiles(id) on delete cascade,
  mk_role text not null default 'member' check (mk_role in ('lead','member')),
  title text, active boolean not null default true, created_at timestamptz not null default now());

create or replace function public.mk_my_role() returns text language sql stable security definer set search_path=public as
$$ select case when public.hr_is_admin() then 'ceo' else (select m.mk_role from mk_members m join hr_profiles p on p.id=m.employee_id
   where m.employee_id=auth.uid() and m.active and p.status='active') end $$;
create or replace function public.mk_is_lead() returns boolean language sql stable security definer set search_path=public as
$$ select coalesce(public.mk_my_role() in ('ceo','lead'), false) $$;

-- ---------- Instagram ----------
create table if not exists public.mk_accounts(
  id text primary key,                         -- id аккаунта Instagram
  username text, name text, picture text, followers int, follows int, media_count int,
  api text not null default 'instagram',       -- instagram (graph.instagram.com) | facebook (graph.facebook.com)
  last_sync_at timestamptz, last_error text, auto_sync boolean not null default true,
  created_at timestamptz not null default now());
create table if not exists public.mk_account_daily(
  account_id text not null references public.mk_accounts(id) on delete cascade, day date not null,
  followers int, media_count int, reach int, views int, profile_views int,
  primary key(account_id, day));
create table if not exists public.mk_posts(
  id text primary key, account_id text references public.mk_accounts(id) on delete cascade,
  kind text, product_type text, caption text, permalink text, thumb text, posted_at timestamptz,
  likes int default 0, comments int default 0, views int default 0, reach int default 0,
  saves int default 0, shares int default 0, interactions int default 0, avg_watch_ms int,
  topic text, note text, viral_notified boolean not null default false, updated_at timestamptz not null default now());
alter table public.mk_posts add column if not exists viral_notified boolean not null default false;
create index if not exists mk_posts_t on public.mk_posts(posted_at desc);
create table if not exists public.mk_post_history(          -- рост просмотров по времени
  post_id text not null references public.mk_posts(id) on delete cascade, at timestamptz not null default now(),
  views int, reach int, likes int, comments int, saves int, shares int, primary key(post_id, at));
create table if not exists public.mk_comments(
  id text primary key, post_id text references public.mk_posts(id) on delete cascade, parent_id text,
  username text, text text, ts timestamptz, like_count int default 0,
  sentiment text not null default 'neutral' check (sentiment in ('positive','negative','question','neutral')),
  from_owner boolean not null default false, answered boolean not null default false,
  handled_by uuid references public.hr_profiles(id), handled_at timestamptz, note text,
  created_at timestamptz not null default now());
create index if not exists mk_comments_t on public.mk_comments(ts desc);

-- ---------- задачи и контент-план ----------
create table if not exists public.mk_tasks(
  id uuid primary key default gen_random_uuid(),
  title text not null, description text,
  kind text not null default 'other' check (kind in ('reels','post','stories','blogger','ads','design','shooting','other')),
  status text not null default 'todo' check (status in ('todo','doing','review','done')),
  priority text not null default 'normal' check (priority in ('low','normal','high')),
  assignee uuid references public.hr_profiles(id) on delete set null,
  due date, publish_at date, post_id text references public.mk_posts(id) on delete set null, result_url text,
  created_by uuid references public.hr_profiles(id), created_at timestamptz not null default now(),
  done_at timestamptz, updated_at timestamptz not null default now());
create index if not exists mk_tasks_a on public.mk_tasks(assignee, status);
create table if not exists public.mk_task_comments(
  id uuid primary key default gen_random_uuid(), task_id uuid not null references public.mk_tasks(id) on delete cascade,
  author uuid references public.hr_profiles(id), body text not null, created_at timestamptz not null default now());

-- ---------- блогеры ----------
create table if not exists public.mk_bloggers(
  id uuid primary key default gen_random_uuid(), name text not null, instagram text, followers int,
  phone text, city text, price numeric, notes text, rating int check (rating between 1 and 5),
  created_at timestamptz not null default now());
create table if not exists public.mk_collabs(
  id uuid primary key default gen_random_uuid(), blogger_id uuid references public.mk_bloggers(id) on delete cascade,
  day date not null default current_date, kind text not null default 'gift' check (kind in ('gift','paid','barter')),
  gift text, cost numeric, currency text default 'USD', sale_op_id uuid, post_url text,
  views int, new_followers int, leads int, status text not null default 'planned' check (status in ('planned','sent','posted','cancelled')),
  notes text, created_by uuid references public.hr_profiles(id), created_at timestamptz not null default now());

-- ---------- RLS ----------
do $$ declare t text; begin
  foreach t in array array['mk_members','mk_accounts','mk_account_daily','mk_posts','mk_post_history','mk_comments','mk_tasks','mk_task_comments','mk_bloggers','mk_collabs'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists mk_read on public.%I', t);
    execute format('drop policy if exists mk_lead on public.%I', t);
    execute format('create policy mk_read on public.%I for select to authenticated using (public.mk_my_role() is not null)', t);
    execute format('create policy mk_lead on public.%I for all to authenticated using (public.mk_is_lead()) with check (public.mk_is_lead())', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated, service_role', t);
  end loop; end $$;
-- участник: отмечает отзывы обработанными, ведёт свои задачи, пишет комментарии к задачам
drop policy if exists mk_member_c on public.mk_comments;
create policy mk_member_c on public.mk_comments for update to authenticated using (public.mk_my_role()='member') with check (public.mk_my_role()='member');
drop policy if exists mk_member_t on public.mk_tasks;
create policy mk_member_t on public.mk_tasks for update to authenticated using (public.mk_my_role()='member' and assignee=auth.uid()) with check (assignee=auth.uid());
drop policy if exists mk_member_tc on public.mk_task_comments;
create policy mk_member_tc on public.mk_task_comments for insert to authenticated with check (public.mk_my_role() is not null and author=auth.uid());
drop policy if exists mk_member_cl on public.mk_collabs;
create policy mk_member_cl on public.mk_collabs for insert to authenticated with check (public.mk_my_role() is not null);

-- ---------- уведомления о задачах ----------
create or replace function public.mk_task_t() returns trigger language plpgsql security definer set search_path=public as $$
begin
  new.updated_at := now();
  if new.status='done' and (tg_op='INSERT' or old.status<>'done') then new.done_at := now(); end if;
  if new.status<>'done' then new.done_at := null; end if;
  if new.assignee is not null and new.assignee<>coalesce(auth.uid(),'00000000-0000-0000-0000-000000000000'::uuid)
     and (tg_op='INSERT' or new.assignee is distinct from old.assignee) then
    insert into hr_notifications(user_id, category, title, body, link)
    values (new.assignee, 'task', 'Маркетинг: новая задача', new.title || coalesce(' · до '||to_char(new.due,'DD.MM'),''), '#/mk-tasks');
  end if;
  if tg_op='UPDATE' and new.status='review' and old.status<>'review' then
    insert into hr_notifications(user_id, category, title, body, link)
    select p.id, 'task', 'Маркетинг: задача на проверке', new.title, '#/mk-tasks'
    from hr_profiles p where p.status='active' and (p.role='admin' or p.id in (select employee_id from mk_members where mk_role='lead' and active));
  end if;
  return new; end $$;
drop trigger if exists mk_task_t on public.mk_tasks;
create trigger mk_task_t before insert or update on public.mk_tasks for each row execute function public.mk_task_t();

-- ---------- подарки блогерам из отчётов продаж (Sotuvchi: Marketing hadya) ----------
create or replace function public.mk_sales_gifts(p_from date default current_date-90, p_to date default current_date)
returns table(op_id uuid, day date, client text, phone text, product text, raw text)
language sql stable security definer set search_path=public as $$
  select o.id, o.op_date, o.client_name, o.client_phone, o.product_name, e.raw_text
  from sl_operations o left join sl_telegram_events e on e.id=o.tg_event_id
  where public.mk_my_role() is not null and o.status='active' and o.employee_id is null
    and o.reason ilike 'Маркетинг%' and o.op_date between p_from and p_to
  order by o.op_date desc $$;
revoke all on function public.mk_sales_gifts(date,date) from public, anon;
grant execute on function public.mk_sales_gifts(date,date) to authenticated;

-- ---------- подключение Instagram (токен хранится только на сервере, в sl_secrets) ----------
create or replace function public.mk_connect(p_token text, p_api text default 'instagram', p_account text default null)
returns text language plpgsql security definer set search_path=public as $$
begin
  if not hr_is_admin() then raise exception 'Только CEO'; end if;
  if coalesce(btrim(p_token),'')='' then raise exception 'Вставьте токен доступа'; end if;
  insert into sl_secrets(key, value, updated_at) values ('mk_ig_token', btrim(p_token), now())
    on conflict (key) do update set value=excluded.value, updated_at=now();
  insert into sl_secrets(key, value, updated_at) values ('mk_ig_api', coalesce(nullif(p_api,''),'instagram'), now())
    on conflict (key) do update set value=excluded.value, updated_at=now();
  insert into sl_secrets(key, value, updated_at) values ('mk_ig_account', coalesce(btrim(p_account),''), now())
    on conflict (key) do update set value=excluded.value, updated_at=now();
  return 'ok'; end $$;
create or replace function public.mk_disconnect() returns text language plpgsql security definer set search_path=public as $$
begin if not hr_is_admin() then raise exception 'Только CEO'; end if;
  delete from sl_secrets where key in ('mk_ig_token','mk_ig_api','mk_ig_account'); update mk_accounts set auto_sync=false; return 'ok'; end $$;
create or replace function public.mk_connected() returns boolean language sql stable security definer set search_path=public as
$$ select public.mk_my_role() is not null and exists(select 1 from sl_secrets where key='mk_ig_token' and value<>'') $$;
create or replace function public.mk_schedule() returns text language plpgsql security definer set search_path=public as $$
declare base text; begin
  if auth.uid() is not null and not hr_is_admin() then raise exception 'Только CEO'; end if;
  base := coalesce(sl_setting('functions_url','null')#>>'{}', '');
  if base='' then base := 'https://qhxiuvmekzqghdizfkna.supabase.co/functions/v1'; end if;
  create extension if not exists pg_net;
  perform cron.unschedule(jobid) from cron.job where jobname='mk_ig_sync';
  perform cron.schedule('mk_ig_sync', '7 */2 * * *', format($c$select net.http_post(url:=%L, headers:=jsonb_build_object('Content-Type','application/json','Authorization','Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InFoeGl1dm1la3pxZ2hkaXpma25hIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTUxOTA5NTEsImV4cCI6MjExMDc2Njk1MX0.AWZpSF1G4qTFpsti0yHMUz8b1ERqE62MDjlihgdOHRE','x-cron-key',(select value from public.sl_secrets where key='cron_key')), body:='{"action":"sync"}'::jsonb, timeout_milliseconds:=150000)$c$, base||'/mk-instagram'));
  return 'ok'; end $$;
revoke all on function public.mk_connect(text,text,text), public.mk_disconnect(), public.mk_schedule() from public, anon;
grant execute on function public.mk_connect(text,text,text), public.mk_disconnect(), public.mk_schedule(), public.mk_connected(), public.mk_my_role(), public.mk_is_lead() to authenticated;
grant select on public.sl_secrets to service_role;
grant execute on function public.mk_my_role() to service_role;
