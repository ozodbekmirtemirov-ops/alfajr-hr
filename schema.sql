-- ALFAJR · HR DEPARTMENT — schema (all tables prefixed hr_, Diplomat tables untouched)
create extension if not exists pgcrypto;

create table if not exists public.hr_departments(id uuid primary key default gen_random_uuid(), name text not null, created_at timestamptz default now());

create table if not exists public.hr_profiles(
  id uuid primary key references auth.users(id) on delete cascade,
  role text not null default 'employee' check (role in ('admin','employee','camera')),
  first_name text not null default '', last_name text not null default '',
  phone text unique, email text, position text, department_id uuid references public.hr_departments(id) on delete set null,
  start_date date default current_date, status text not null default 'active' check (status in ('active','disabled')),
  salary numeric not null default 0, office_id uuid,
  schedule jsonb not null default '{"start":"09:00","end":"18:00","days":[1,2,3,4,5,6]}',
  photo_url text, webauthn jsonb not null default '[]', lang text default 'ru', created_at timestamptz default now());

create table if not exists public.hr_office_locations(
  id uuid primary key default gen_random_uuid(), name text not null, address text,
  lat double precision not null, lng double precision not null, radius int not null default 30,
  work_days int[] not null default '{1,2,3,4,5,6}', start_time time not null default '09:00', end_time time not null default '18:00',
  late_grace_min int not null default 0, created_at timestamptz default now());
alter table public.hr_profiles drop constraint if exists hr_profiles_office_fk;
alter table public.hr_profiles add constraint hr_profiles_office_fk foreign key (office_id) references public.hr_office_locations(id) on delete set null;

create table if not exists public.hr_attendance(
  id uuid primary key default gen_random_uuid(), employee_id uuid not null references public.hr_profiles(id) on delete cascade,
  date date not null default (now() at time zone 'Asia/Tashkent')::date,
  check_in timestamptz, check_out timestamptz, late_min int default 0, worked_min int default 0,
  status text default 'present' check (status in ('present','late','absent','excused','day_off')),
  office_id uuid references public.hr_office_locations(id) on delete set null,
  lat double precision, lng double precision, accuracy double precision, distance_m double precision,
  bio_verified boolean default false, method text default 'gps', note text, created_at timestamptz default now(),
  unique(employee_id,date));

create table if not exists public.hr_regulations(
  id uuid primary key default gen_random_uuid(), title text not null, description text,
  content jsonb not null default '{}', -- {rules:[],actions:[],deadlines:[],norms:[],late_rules:[],behavior:[],phone_rules:[],kpi_rules:[],consequences:[],raw_text:""}
  fine_rules jsonb not null default '[]', -- [{code,title,condition,amount}]
  file_url text, start_date date, end_date date, version int not null default 1,
  admin_id uuid references public.hr_profiles(id) on delete set null, created_at timestamptz default now(), updated_at timestamptz default now());
create table if not exists public.hr_regulation_versions(id uuid primary key default gen_random_uuid(), regulation_id uuid references public.hr_regulations(id) on delete cascade, version int, snapshot jsonb, created_by uuid, created_at timestamptz default now());
create table if not exists public.hr_regulation_assignments(
  id uuid primary key default gen_random_uuid(), regulation_id uuid not null references public.hr_regulations(id) on delete cascade,
  employee_id uuid references public.hr_profiles(id) on delete cascade, department_id uuid references public.hr_departments(id) on delete cascade,
  acknowledged_at timestamptz, created_at timestamptz default now());
create table if not exists public.hr_regulation_tasks(
  id uuid primary key default gen_random_uuid(), regulation_id uuid references public.hr_regulations(id) on delete cascade,
  employee_id uuid not null references public.hr_profiles(id) on delete cascade, title text not null,
  frequency text default 'once' check (frequency in ('once','daily','weekly','monthly')), target int default 1, unit text,
  due_date date, status text default 'pending' check (status in ('pending','done','overdue','cancelled')),
  done_count int default 0, done_at timestamptz, source text default 'manual', created_at timestamptz default now());

create table if not exists public.hr_kpi_goals(
  id uuid primary key default gen_random_uuid(), employee_id uuid not null references public.hr_profiles(id) on delete cascade,
  title text not null, unit text, target numeric not null, reward numeric not null default 0,
  period_start date not null, period_end date not null, weekly_targets jsonb default '[]', daily_target numeric,
  conditions text default 'Цель выполнена на 100%', status text default 'active' check (status in ('active','closed','cancelled')),
  created_by uuid, created_at timestamptz default now());
create table if not exists public.hr_kpi_progress(
  id uuid primary key default gen_random_uuid(), goal_id uuid not null references public.hr_kpi_goals(id) on delete cascade,
  employee_id uuid not null references public.hr_profiles(id) on delete cascade, date date not null default current_date,
  value numeric not null, note text, created_by uuid, created_at timestamptz default now());
create table if not exists public.hr_kpi_rewards(
  id uuid primary key default gen_random_uuid(), goal_id uuid references public.hr_kpi_goals(id) on delete cascade,
  employee_id uuid not null references public.hr_profiles(id) on delete cascade, amount numeric not null,
  status text default 'earned' check (status in ('earned','confirmed','paid','rejected')), period text,
  confirmed_by uuid, confirmed_at timestamptz, created_at timestamptz default now());

create table if not exists public.hr_salary_records(
  id uuid primary key default gen_random_uuid(), employee_id uuid not null references public.hr_profiles(id) on delete cascade,
  period text not null, base numeric default 0, kpi numeric default 0, deductions numeric default 0, total numeric default 0,
  status text default 'draft' check (status in ('draft','approved','paid')), details jsonb default '{}', created_at timestamptz default now(),
  unique(employee_id,period));

create table if not exists public.hr_penalties(
  id uuid primary key default gen_random_uuid(), employee_id uuid not null references public.hr_profiles(id) on delete cascade,
  regulation_id uuid references public.hr_regulations(id) on delete set null, rule text, type text, amount numeric default 0,
  occurred_at timestamptz default now(), evidence jsonb default '[]', ai_comment text,
  status text default 'pending' check (status in ('pending','approved','rejected','cancelled','disputed')),
  source text default 'system', decided_by uuid, decided_at timestamptz, created_at timestamptz default now());
create table if not exists public.hr_penalty_reviews(
  id uuid primary key default gen_random_uuid(), penalty_id uuid not null references public.hr_penalties(id) on delete cascade,
  author_id uuid references public.hr_profiles(id) on delete set null,
  action text check (action in ('approve','reject','request_review','comment','dispute','cancel')), comment text, created_at timestamptz default now());

create table if not exists public.hr_notifications(
  id uuid primary key default gen_random_uuid(), user_id uuid not null references public.hr_profiles(id) on delete cascade,
  category text, title text not null, body text, link text, read_at timestamptz, created_at timestamptz default now());

create table if not exists public.hr_camera_devices(
  id uuid primary key default gen_random_uuid(), name text not null, location text, slot int,
  stream_url text, status text default 'offline' check (status in ('online','offline','disabled')),
  allowed_events jsonb default '["motion","presence","absence","phone"]', zones jsonb default '[]', last_seen timestamptz, created_at timestamptz default now());
create table if not exists public.hr_camera_events(
  id uuid primary key default gen_random_uuid(), camera_id uuid references public.hr_camera_devices(id) on delete cascade,
  type text not null, started_at timestamptz default now(), duration_s int, zone text, employee_id uuid references public.hr_profiles(id) on delete set null,
  snapshot_path text, ai_comment text, status text default 'pending' check (status in ('pending','confirmed','dismissed')),
  expires_at timestamptz default now()+interval '30 days', created_at timestamptz default now());
create table if not exists public.hr_camera_event_reviews(
  id uuid primary key default gen_random_uuid(), event_id uuid references public.hr_camera_events(id) on delete cascade,
  admin_id uuid, decision text, comment text, created_at timestamptz default now());

create table if not exists public.hr_audit_logs(id bigserial primary key, actor_id uuid, action text, entity text, entity_id text, details jsonb, created_at timestamptz default now());
create table if not exists public.hr_employee_comments(id uuid primary key default gen_random_uuid(), employee_id uuid references public.hr_profiles(id) on delete cascade, admin_id uuid, body text, created_at timestamptz default now());
create table if not exists public.hr_settings(key text primary key, value jsonb, updated_at timestamptz default now());

-- ===== helpers =====
create or replace function public.hr_is_admin() returns boolean language sql stable security definer set search_path=public as
$$ select exists(select 1 from hr_profiles where id=auth.uid() and role='admin' and status='active') $$;
create or replace function public.hr_my_dept() returns uuid language sql stable security definer set search_path=public as
$$ select department_id from hr_profiles where id=auth.uid() $$;
create or replace function public.hr_is_camera() returns boolean language sql stable security definer set search_path=public as
$$ select exists(select 1 from hr_profiles where id=auth.uid() and role='camera' and status='active') $$;

-- server-side attendance validation: server time, distance, lateness (do not trust client)
create or replace function public.hr_attendance_guard() returns trigger language plpgsql security definer set search_path=public as $$
declare o hr_office_locations; p hr_profiles; d double precision; local_now timestamp; st time; en time; begin
  if hr_is_admin() then return new; end if;
  select * into p from hr_profiles where id=auth.uid();
  if p.id is null or new.employee_id<>p.id or p.status<>'active' then raise exception 'not allowed'; end if;
  select * into o from hr_office_locations where id=coalesce(new.office_id,p.office_id);
  if o.id is null then raise exception 'Офис не назначен'; end if;
  if new.lat is null or new.lng is null then raise exception 'Нет координат'; end if;
  d := 2*6371000*asin(sqrt(power(sin(radians(new.lat-o.lat)/2),2)+cos(radians(o.lat))*cos(radians(new.lat))*power(sin(radians(new.lng-o.lng)/2),2)));
  if d > o.radius then raise exception 'Вне радиуса офиса (% м)', round(d); end if;
  new.distance_m := round(d); new.office_id := o.id;
  local_now := now() at time zone 'Asia/Tashkent';
  st := coalesce((p.schedule->>'start')::time, o.start_time); en := coalesce((p.schedule->>'end')::time, o.end_time);
  if tg_op='INSERT' then
    new.date := local_now::date; new.check_in := now(); new.check_out := null; new.method := coalesce(new.method,'gps');
    new.late_min := greatest(0, floor(extract(epoch from (local_now::time - st))/60)::int - o.late_grace_min);
    new.status := case when new.late_min>0 then 'late' else 'present' end;
  else
    if old.check_out is not null then raise exception 'Уход уже отмечен'; end if;
    new.check_in := old.check_in; new.date := old.date; new.late_min := old.late_min; new.status := old.status;
    new.check_out := now(); new.worked_min := floor(extract(epoch from (now()-old.check_in))/60)::int;
  end if;
  return new; end $$;
drop trigger if exists hr_attendance_guard_t on public.hr_attendance;
create trigger hr_attendance_guard_t before insert or update on public.hr_attendance for each row execute function public.hr_attendance_guard();

-- employees may only change status/done fields of their tasks, may only dispute their penalties
create or replace function public.hr_task_guard() returns trigger language plpgsql security definer set search_path=public as $$
begin if hr_is_admin() then return new; end if;
  if new.employee_id<>auth.uid() or new.title<>old.title or new.target<>old.target or coalesce(new.due_date,'1900-01-01')<>coalesce(old.due_date,'1900-01-01') or new.regulation_id is distinct from old.regulation_id then raise exception 'not allowed'; end if;
  return new; end $$;
drop trigger if exists hr_task_guard_t on public.hr_regulation_tasks;
create trigger hr_task_guard_t before update on public.hr_regulation_tasks for each row execute function public.hr_task_guard();

-- ===== RLS =====
do $$ declare t text; begin
  foreach t in array array['hr_departments','hr_profiles','hr_office_locations','hr_attendance','hr_regulations','hr_regulation_versions','hr_regulation_assignments','hr_regulation_tasks','hr_kpi_goals','hr_kpi_progress','hr_kpi_rewards','hr_salary_records','hr_penalties','hr_penalty_reviews','hr_notifications','hr_camera_devices','hr_camera_events','hr_camera_event_reviews','hr_audit_logs','hr_employee_comments','hr_settings'] loop
    execute format('alter table public.%I enable row level security',t);
    execute format('drop policy if exists admin_all on public.%I',t);
    execute format('create policy admin_all on public.%I for all to authenticated using (public.hr_is_admin()) with check (public.hr_is_admin())',t);
  end loop; end $$;

-- read-for-all-staff tables
drop policy if exists staff_read on public.hr_departments; create policy staff_read on public.hr_departments for select to authenticated using (true);
drop policy if exists staff_read on public.hr_office_locations; create policy staff_read on public.hr_office_locations for select to authenticated using (true);
drop policy if exists staff_read on public.hr_settings; create policy staff_read on public.hr_settings for select to authenticated using (true);
-- profiles: own row; colleagues' basic info is exposed via view hr_directory
drop policy if exists own_read on public.hr_profiles; create policy own_read on public.hr_profiles for select to authenticated using (id=auth.uid());
drop policy if exists own_update on public.hr_profiles; create policy own_update on public.hr_profiles for update to authenticated using (id=auth.uid()) with check (id=auth.uid());
create or replace function public.hr_profile_self_guard() returns trigger language plpgsql security definer set search_path=public as $$
begin if hr_is_admin() then return new; end if;
  if new.role<>old.role or new.salary<>old.salary or new.status<>old.status or new.department_id is distinct from old.department_id or new.position is distinct from old.position or new.office_id is distinct from old.office_id or new.schedule<>old.schedule or new.phone is distinct from old.phone then raise exception 'not allowed'; end if;
  return new; end $$;
drop trigger if exists hr_profile_self_guard_t on public.hr_profiles;
create trigger hr_profile_self_guard_t before update on public.hr_profiles for each row execute function public.hr_profile_self_guard();
create or replace view public.hr_directory with (security_invoker=false) as
  select id, first_name, last_name, position, department_id, photo_url, status from public.hr_profiles where role<>'camera';
grant select on public.hr_directory to authenticated;

-- own-data tables (employee_id)
do $$ declare t text; begin
  foreach t in array array['hr_attendance','hr_regulation_tasks','hr_kpi_goals','hr_kpi_progress','hr_kpi_rewards','hr_salary_records','hr_penalties'] loop
    execute format('drop policy if exists own_read on public.%I',t);
    execute format('create policy own_read on public.%I for select to authenticated using (employee_id=auth.uid())',t);
  end loop; end $$;
drop policy if exists own_insert on public.hr_attendance; create policy own_insert on public.hr_attendance for insert to authenticated with check (employee_id=auth.uid());
drop policy if exists own_update on public.hr_attendance; create policy own_update on public.hr_attendance for update to authenticated using (employee_id=auth.uid()) with check (employee_id=auth.uid());
drop policy if exists own_update on public.hr_regulation_tasks; create policy own_update on public.hr_regulation_tasks for update to authenticated using (employee_id=auth.uid()) with check (employee_id=auth.uid());
-- regulations visible if assigned to me or my department
drop policy if exists assigned_read on public.hr_regulations; create policy assigned_read on public.hr_regulations for select to authenticated using (exists(select 1 from public.hr_regulation_assignments a where a.regulation_id=hr_regulations.id and (a.employee_id=auth.uid() or a.department_id=public.hr_my_dept())));
drop policy if exists own_read on public.hr_regulation_assignments; create policy own_read on public.hr_regulation_assignments for select to authenticated using (employee_id=auth.uid() or department_id=public.hr_my_dept());
drop policy if exists own_ack on public.hr_regulation_assignments; create policy own_ack on public.hr_regulation_assignments for update to authenticated using (employee_id=auth.uid()) with check (employee_id=auth.uid());
-- penalty reviews: employee reads reviews of own penalties and may add dispute/comment
drop policy if exists own_read on public.hr_penalty_reviews; create policy own_read on public.hr_penalty_reviews for select to authenticated using (exists(select 1 from public.hr_penalties p where p.id=penalty_id and p.employee_id=auth.uid()));
drop policy if exists own_dispute on public.hr_penalty_reviews; create policy own_dispute on public.hr_penalty_reviews for insert to authenticated with check (author_id=auth.uid() and action in ('dispute','comment') and exists(select 1 from public.hr_penalties p where p.id=penalty_id and p.employee_id=auth.uid()));
create or replace function public.hr_dispute_penalty(pid uuid, reason text) returns void language plpgsql security definer set search_path=public as $$
begin update hr_penalties set status='disputed' where id=pid and employee_id=auth.uid() and status in ('pending','approved');
  if not found then raise exception 'not allowed'; end if;
  insert into hr_penalty_reviews(penalty_id,author_id,action,comment) values(pid,auth.uid(),'dispute',reason);
  insert into hr_notifications(user_id,category,title,body,link) select id,'penalty','Новое возражение по штрафу',reason,'#/penalties' from hr_profiles where role='admin' and status='active';
end $$;
grant execute on function public.hr_dispute_penalty(uuid,text) to authenticated;
-- notifications: own read/mark read; any staff may notify admins (e.g. attendance), via function
drop policy if exists own_read on public.hr_notifications; create policy own_read on public.hr_notifications for select to authenticated using (user_id=auth.uid());
drop policy if exists own_update on public.hr_notifications; create policy own_update on public.hr_notifications for update to authenticated using (user_id=auth.uid()) with check (user_id=auth.uid());
create or replace function public.hr_notify_admins(cat text, ttl text, bdy text, lnk text) returns void language sql security definer set search_path=public as
$$ insert into hr_notifications(user_id,category,title,body,link) select id,cat,ttl,bdy,lnk from hr_profiles where role='admin' and status='active' and auth.uid() is not null $$;
grant execute on function public.hr_notify_admins(text,text,text,text) to authenticated;
-- audit: anyone authenticated may append own actions
drop policy if exists own_insert on public.hr_audit_logs; create policy own_insert on public.hr_audit_logs for insert to authenticated with check (actor_id=auth.uid());
-- camera agent account
drop policy if exists cam_read on public.hr_camera_devices; create policy cam_read on public.hr_camera_devices for select to authenticated using (public.hr_is_camera());
drop policy if exists cam_update on public.hr_camera_devices; create policy cam_update on public.hr_camera_devices for update to authenticated using (public.hr_is_camera()) with check (public.hr_is_camera());
drop policy if exists cam_insert on public.hr_camera_events; create policy cam_insert on public.hr_camera_events for insert to authenticated with check (public.hr_is_camera());

-- ===== storage =====
insert into storage.buckets(id,name,public) values ('hr-files','hr-files',false) on conflict do nothing;
insert into storage.buckets(id,name,public) values ('hr-snapshots','hr-snapshots',false) on conflict do nothing;
drop policy if exists hr_files_admin on storage.objects; create policy hr_files_admin on storage.objects for all to authenticated using (bucket_id in ('hr-files','hr-snapshots') and public.hr_is_admin()) with check (bucket_id in ('hr-files','hr-snapshots') and public.hr_is_admin());
drop policy if exists hr_files_read on storage.objects; create policy hr_files_read on storage.objects for select to authenticated using (bucket_id='hr-files');
drop policy if exists hr_snap_cam on storage.objects; create policy hr_snap_cam on storage.objects for insert to authenticated with check (bucket_id='hr-snapshots' and public.hr_is_camera());

-- retention: remove expired camera events
create or replace function public.hr_purge_expired() returns void language sql security definer set search_path=public as $$ delete from hr_camera_events where expires_at<now() $$;

-- realtime
do $$ begin alter publication supabase_realtime add table public.hr_notifications; exception when others then null; end $$;
do $$ begin alter publication supabase_realtime add table public.hr_attendance; exception when others then null; end $$;
do $$ begin alter publication supabase_realtime add table public.hr_camera_events; exception when others then null; end $$;

insert into public.hr_settings(key,value) values ('company','{"name":"Alfajr Premium Brand","currency":"USD","salary_formula":"base_prorated","grace_min":0}') on conflict do nothing;

-- hardening
revoke all on public.hr_directory from anon;
create or replace function public.hr_purge_expired() returns void language plpgsql security definer set search_path=public as $$ begin if not hr_is_admin() then raise exception 'not allowed'; end if; delete from hr_camera_events where expires_at<now(); end $$;
revoke execute on function public.hr_purge_expired() from public, anon;
grant execute on function public.hr_purge_expired() to authenticated;
revoke execute on function public.hr_notify_admins(text,text,text,text) from public, anon;
revoke execute on function public.hr_dispute_penalty(uuid,text) from public, anon;
select count(*) as hr_tables from information_schema.tables where table_schema='public' and table_name like 'hr_%';
