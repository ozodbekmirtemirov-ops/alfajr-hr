-- =====================================================================
-- ALFAJR · SALES DEPARTMENT — схема (все таблицы с префиксом sl_)
-- Таблицы HR (hr_*) и Diplomat не изменяются. Скрипт идемпотентный:
-- его можно запускать повторно.
-- Пользователи/сотрудники/роли: hr_profiles (role='admin' = CEO).
-- Роли отдела продаж: sl_members.sales_role = 'rop' | 'operator'.
-- Деньги: numeric(14,2), курсы numeric(18,6). Никаких float для денег.
-- =====================================================================
create extension if not exists pgcrypto;

-- ---------- справочники и команды ----------
create table if not exists public.sl_teams(
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  rop_id uuid references public.hr_profiles(id) on delete set null,
  active boolean not null default true,
  created_at timestamptz not null default now());

create table if not exists public.sl_members(
  employee_id uuid primary key references public.hr_profiles(id) on delete cascade,
  team_id uuid references public.sl_teams(id) on delete set null,
  sales_role text not null default 'operator' check (sales_role in ('rop','operator')),
  code text unique,                         -- стабильный код оператора (напр. OP07) для Telegram
  amo_user_id bigint unique,                -- ID пользователя в amoCRM
  tg_user_id bigint unique,                 -- Telegram user id (если пишет сам)
  active boolean not null default true,
  created_at timestamptz not null default now());

-- таблица соответствий «как написано в сообщении» -> сотрудник
create table if not exists public.sl_aliases(
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.hr_profiles(id) on delete cascade,
  alias text not null,
  alias_norm text generated always as (lower(regexp_replace(btrim(alias),'\s+',' ','g'))) stored,
  created_at timestamptz not null default now(),
  unique(alias_norm));

create table if not exists public.sl_products(
  id uuid primary key default gen_random_uuid(),
  name text not null,
  name_norm text generated always as (lower(btrim(name))) stored unique,
  active boolean not null default true,
  created_at timestamptz not null default now());

create table if not exists public.sl_fx_rates(
  id uuid primary key default gen_random_uuid(),
  rate_date date not null,
  from_cur text not null check (from_cur ~ '^[A-Z]{3}$'),
  to_cur text not null check (to_cur ~ '^[A-Z]{3}$'),
  rate numeric(18,6) not null check (rate > 0),
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  unique(rate_date, from_cur, to_cur),
  check (from_cur <> to_cur));

-- ---------- Telegram ----------
create table if not exists public.sl_telegram_groups(
  id uuid primary key default gen_random_uuid(),
  chat_id bigint not null unique,
  title text,
  active boolean not null default true,
  created_at timestamptz not null default now());

create table if not exists public.sl_telegram_events(
  id uuid primary key default gen_random_uuid(),
  chat_id bigint not null,
  message_id bigint not null,
  update_id bigint,
  from_user_id bigint,
  from_name text,
  msg_date timestamptz,
  raw_text text,
  kind text,                                 -- sale | gift | refund | null
  parsed jsonb not null default '{}',
  status text not null default 'received' check (status in ('received','accepted','duplicate','invalid','unknown_operator','ignored','edited')),
  error text,
  operation_id uuid,
  created_at timestamptz not null default now(),
  unique(chat_id, message_id));
create index if not exists sl_tg_events_status on public.sl_telegram_events(status, created_at desc);

-- ---------- единый журнал операций: продажа / Hadya / возврат ----------
create table if not exists public.sl_operations(
  id uuid primary key default gen_random_uuid(),
  type text not null check (type in ('sale','gift','refund')),
  ext_id text not null,                      -- Sale ID / Gift ID / Refund ID из сообщения
  employee_id uuid references public.hr_profiles(id),   -- null: подарок от маркетинга (блогеру)
  team_id uuid references public.sl_teams(id) on delete set null,   -- команда на момент операции
  client_name text,
  client_phone text,
  product_id uuid references public.sl_products(id) on delete set null,
  product_name text,
  amount numeric(14,2) not null check (amount >= 0),
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  op_date date not null,
  crm_deal_id bigint,                        -- ID сделки amoCRM
  original_id uuid references public.sl_operations(id),             -- для возврата: исходная продажа
  reason text,                               -- причина возврата / комментарий
  source text not null default 'manual' check (source in ('telegram','manual','import')),
  tg_event_id uuid references public.sl_telegram_events(id) on delete set null,
  status text not null default 'active' check (status in ('active','cancelled')),
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(type, ext_id),
  check ((type = 'refund') = (original_id is not null)),
  check (type = 'gift' or amount > 0));
-- одна сделка amoCRM = максимум одна активная продажа (нет двойного учёта amoCRM + Telegram)
create unique index if not exists sl_ops_one_sale_per_deal on public.sl_operations(crm_deal_id) where type='sale' and status='active' and crm_deal_id is not null;
create index if not exists sl_ops_emp_date on public.sl_operations(employee_id, op_date);
create index if not exists sl_ops_date on public.sl_operations(op_date, type);
create index if not exists sl_ops_orig on public.sl_operations(original_id) where original_id is not null;

create table if not exists public.sl_operation_history(
  id bigserial primary key,
  operation_id uuid not null references public.sl_operations(id) on delete cascade,
  old_value jsonb not null,
  new_value jsonb not null,
  changed_by uuid,
  reason text not null,
  created_at timestamptz not null default now());

-- ---------- журнал интеграций ----------
create table if not exists public.sl_integrations(
  key text primary key check (key in ('telegram','amocrm','ai')),
  status text not null default 'not_configured' check (status in ('not_configured','connected','disconnected','error')),
  config jsonb not null default '{}',        -- только несекретные настройки
  last_sync_at timestamptz,
  last_event_at timestamptz,
  last_check_at timestamptz,
  last_error text,
  auto_sync boolean not null default true,
  updated_at timestamptz not null default now());
insert into public.sl_integrations(key) values ('telegram'),('amocrm'),('ai') on conflict do nothing;

-- секреты: RLS без политик => доступны только service_role (Edge Functions)
create table if not exists public.sl_secrets(key text primary key, value text not null, updated_at timestamptz not null default now());

create table if not exists public.sl_integration_logs(
  id bigserial primary key,
  integration text not null,
  level text not null default 'info' check (level in ('info','warn','error')),
  message text not null,
  details jsonb not null default '{}',
  created_at timestamptz not null default now());
create index if not exists sl_ilogs_idx on public.sl_integration_logs(integration, created_at desc);

create table if not exists public.sl_sync_runs(
  id bigserial primary key,
  integration text not null default 'amocrm',
  trigger text not null default 'manual' check (trigger in ('manual','auto')),
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  status text not null default 'running' check (status in ('running','ok','error')),
  stats jsonb not null default '{}',
  error text);

create table if not exists public.sl_bot_outages(
  id bigserial primary key,
  started_at timestamptz not null default now(),
  ended_at timestamptz,
  reason text);

-- ---------- amoCRM ----------
create table if not exists public.sl_crm_contacts(
  amo_id bigint primary key,
  name text, phone text, email text,
  responsible_amo_id bigint,
  created_at_crm timestamptz, updated_at_crm timestamptz,
  synced_at timestamptz not null default now());

-- в amoCRM «сделка» = lead. Одна таблица: лид / сделка.
create table if not exists public.sl_crm_leads(
  amo_id bigint primary key,
  name text,
  price numeric(14,2),
  pipeline_id bigint, status_id bigint,
  stage text not null default 'new' check (stage in ('new','contacted','in_progress','interested','negotiation','won','lost')),
  responsible_amo_id bigint,
  employee_id uuid references public.hr_profiles(id) on delete set null,
  contact_id bigint,
  loss_reason text,
  created_at_crm timestamptz,
  closed_at timestamptz,
  first_contact_at timestamptz,            -- «обработан»: первое действие оператора
  updated_at_crm timestamptz,
  synced_at timestamptz not null default now());
create index if not exists sl_leads_emp on public.sl_crm_leads(employee_id, created_at_crm);

create table if not exists public.sl_crm_lead_events(
  amo_id text primary key,                 -- ID события amoCRM
  lead_id bigint not null,
  from_status bigint, to_status bigint,
  from_stage text, to_stage text,
  employee_id uuid references public.hr_profiles(id) on delete set null,
  created_at_crm timestamptz not null);
create index if not exists sl_lead_ev_idx on public.sl_crm_lead_events(lead_id, created_at_crm);

create table if not exists public.sl_crm_calls(
  amo_id text primary key,
  lead_id bigint, contact_id bigint,
  employee_id uuid references public.hr_profiles(id) on delete set null,
  direction text check (direction in ('in','out')),
  duration_s int, phone text, recording_url text,
  is_repeat boolean not null default false,
  called_at timestamptz not null);
create index if not exists sl_calls_emp on public.sl_crm_calls(employee_id, called_at);

-- этапы воронки: соответствие статусов amoCRM
create table if not exists public.sl_crm_stage_map(
  pipeline_id bigint not null, status_id bigint not null,
  status_name text, pipeline_name text,
  stage text not null check (stage in ('new','contacted','in_progress','interested','negotiation','won','lost')),
  primary key(pipeline_id, status_id));

-- задачи: из amoCRM и внутренние (РОП -> оператор)
create table if not exists public.sl_tasks(
  id uuid primary key default gen_random_uuid(),
  source text not null default 'internal' check (source in ('internal','amocrm')),
  amo_id bigint unique,
  employee_id uuid not null references public.hr_profiles(id) on delete cascade,
  lead_id bigint,
  title text not null,
  due_at timestamptz,
  status text not null default 'open' check (status in ('open','done','cancelled')),
  done_at timestamptz,
  result text,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now());
create index if not exists sl_tasks_emp on public.sl_tasks(employee_id, due_at);

-- ---------- планы ----------
create table if not exists public.sl_plans(
  id uuid primary key default gen_random_uuid(),
  scope text not null check (scope in ('department','team','operator')),
  team_id uuid references public.sl_teams(id) on delete cascade,
  employee_id uuid references public.hr_profiles(id) on delete cascade,
  period_start date not null, period_end date not null,
  currency text not null default 'USD',
  target_amount numeric(14,2), target_count int, target_conversion numeric(5,2), target_processed int,
  note text,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  check (period_end >= period_start),
  check ((scope='department' and team_id is null and employee_id is null) or (scope='team' and team_id is not null and employee_id is null) or (scope='operator' and employee_id is not null)));

-- ---------- контроль качества ----------
create table if not exists public.sl_quality_reviews(
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.hr_profiles(id) on delete cascade,
  reviewer_id uuid default auth.uid(),
  lead_id bigint, call_id text, recording_url text,
  score_communication int check (score_communication between 1 and 5),
  score_script int check (score_script between 1 and 5),
  score_speed int check (score_speed between 1 and 5),
  score_total numeric(3,1) generated always as ((coalesce(score_communication,0)+coalesce(score_script,0)+coalesce(score_speed,0))::numeric / nullif((score_communication is not null)::int+(score_script is not null)::int+(score_speed is not null)::int,0)) stored,
  complaint boolean not null default false,
  fail_reason text,
  comment text,
  reviewed_at date not null default (now() at time zone 'Asia/Tashkent')::date,
  created_at timestamptz not null default now());

-- ---------- PAYROLL ----------
-- правила оплаты: только добавление (история). Действует с 1-го числа месяца.
create table if not exists public.sl_salary_rules(
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.hr_profiles(id) on delete cascade,
  effective_from date not null check (extract(day from effective_from) = 1),
  fixed_salary numeric(14,2) not null default 0 check (fixed_salary >= 0),
  currency text not null default 'USD' check (currency ~ '^[A-Z]{3}$'),
  basis text not null default 'whole' check (basis in ('whole')),
  reason text,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now());
create index if not exists sl_rules_emp on public.sl_salary_rules(employee_id, effective_from desc, created_at desc);

-- диапазоны: [min_amount ; max_amount) — нижняя граница ВКЛЮЧИТЕЛЬНО, верхняя НЕ включительно; последний без верхней границы
create table if not exists public.sl_salary_tiers(
  id uuid primary key default gen_random_uuid(),
  rule_id uuid not null references public.sl_salary_rules(id) on delete cascade,
  min_amount numeric(14,2) not null check (min_amount >= 0),
  max_amount numeric(14,2),
  rate numeric(6,3) not null check (rate >= 0 and rate <= 100),
  check (max_amount is null or max_amount > min_amount),
  unique(rule_id, min_amount));

create table if not exists public.sl_payroll_periods(
  period text primary key check (period ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  status text not null default 'open' check (status in ('open','closed')),
  created_at timestamptz not null default now());

create table if not exists public.sl_bonuses(
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.hr_profiles(id) on delete cascade,
  amount numeric(14,2) not null check (amount > 0),
  currency text not null default 'USD',
  reason text not null,
  op_date date not null,
  status text not null default 'approved' check (status in ('draft','approved','cancelled')),
  cancel_reason text, cancelled_by uuid, cancelled_at timestamptz,
  created_by uuid default auth.uid(), created_at timestamptz not null default now());
create table if not exists public.sl_penalties(
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.hr_profiles(id) on delete cascade,
  amount numeric(14,2) not null check (amount > 0),
  currency text not null default 'USD',
  reason text not null,
  op_date date not null,
  status text not null default 'approved' check (status in ('draft','approved','cancelled')),
  cancel_reason text, cancelled_by uuid, cancelled_at timestamptz,
  created_by uuid default auth.uid(), created_at timestamptz not null default now());
create table if not exists public.sl_advances(
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.hr_profiles(id) on delete cascade,
  amount numeric(14,2) not null check (amount > 0),
  currency text not null default 'USD',
  op_date date not null,
  comment text,
  status text not null default 'active' check (status in ('active','cancelled')),
  cancel_reason text, cancelled_by uuid, cancelled_at timestamptz,
  idem_key text unique,
  created_by uuid default auth.uid(), created_at timestamptz not null default now());

create table if not exists public.sl_payroll_calcs(
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.hr_profiles(id) on delete cascade,
  period text not null,
  status text not null default 'pending' check (status in ('pending','calculated','approved','paid')),
  currency text not null default 'USD',
  rule_id uuid references public.sl_salary_rules(id),
  fixed_salary numeric(14,2) not null default 0,
  gross_sales numeric(14,2) not null default 0,
  refunds numeric(14,2) not null default 0,
  net_sales numeric(14,2) not null default 0,
  rate numeric(6,3) not null default 0,
  commission numeric(14,2) not null default 0,
  bonuses numeric(14,2) not null default 0,
  penalties numeric(14,2) not null default 0,
  earned numeric(14,2) not null default 0,
  carry_in numeric(14,2) not null default 0,
  advances numeric(14,2) not null default 0,
  paid numeric(14,2) not null default 0,
  remaining numeric(14,2) not null default 0,
  details jsonb not null default '{}',
  warnings jsonb not null default '[]',
  calculated_at timestamptz, calculated_by uuid,
  approved_at timestamptz, approved_by uuid, approved_total numeric(14,2),
  created_at timestamptz not null default now(),
  unique(employee_id, period));

create table if not exists public.sl_payments(
  id uuid primary key default gen_random_uuid(),
  calc_id uuid not null references public.sl_payroll_calcs(id),
  employee_id uuid not null references public.hr_profiles(id),
  period text not null,
  amount numeric(14,2) not null check (amount > 0),
  currency text not null,
  paid_at date not null,
  method text not null default 'cash',
  comment text,
  idem_key text unique,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now());

-- =====================================================================
-- ПРАВА ДОСТУПА
-- =====================================================================
create or replace function public.sl_is_ceo() returns boolean language sql stable security definer set search_path=public as
$$ select public.hr_is_admin() $$;
create or replace function public.sl_my_role() returns text language sql stable security definer set search_path=public as
$$ select case when public.hr_is_admin() then 'ceo' else (select m.sales_role from sl_members m join hr_profiles p on p.id=m.employee_id where m.employee_id=auth.uid() and m.active and p.status='active') end $$;
-- сотрудники, которых видит текущий пользователь
create or replace function public.sl_visible_emps() returns setof uuid language sql stable security definer set search_path=public as $$
  select id from hr_profiles where public.hr_is_admin()
  union select auth.uid() where exists(select 1 from sl_members where employee_id=auth.uid() and active)
  union select m.employee_id from sl_members m join sl_teams t on t.id=m.team_id
        where t.rop_id=auth.uid() and exists(select 1 from sl_members r where r.employee_id=auth.uid() and r.sales_role='rop' and r.active) $$;
create or replace function public.sl_can_see(emp uuid) returns boolean language sql stable security definer set search_path=public as
$$ select emp in (select public.sl_visible_emps()) $$;
-- РОП может управлять (задачи, оценки) только своей командой
create or replace function public.sl_can_manage(emp uuid) returns boolean language sql stable security definer set search_path=public as $$
  select public.hr_is_admin() or exists(select 1 from sl_members m join sl_teams t on t.id=m.team_id
     join sl_members r on r.employee_id=auth.uid() and r.sales_role='rop' and r.active
     where m.employee_id=emp and t.rop_id=auth.uid()) $$;
create or replace function public.sl_my_teams() returns setof uuid language sql stable security definer set search_path=public as $$
  select id from sl_teams where public.hr_is_admin() or rop_id=auth.uid()
  union select team_id from sl_members where employee_id=auth.uid() and team_id is not null $$;

do $$ declare t text; begin
  foreach t in array array['sl_teams','sl_members','sl_aliases','sl_products','sl_fx_rates','sl_telegram_groups','sl_telegram_events','sl_operations','sl_operation_history','sl_integrations','sl_secrets','sl_integration_logs','sl_sync_runs','sl_bot_outages','sl_crm_contacts','sl_crm_leads','sl_crm_lead_events','sl_crm_calls','sl_crm_stage_map','sl_tasks','sl_plans','sl_quality_reviews','sl_salary_rules','sl_salary_tiers','sl_payroll_periods','sl_bonuses','sl_penalties','sl_advances','sl_payroll_calcs','sl_payments'] loop
    execute format('alter table public.%I enable row level security',t);
    execute format('drop policy if exists ceo_all on public.%I',t);
    if t <> 'sl_secrets' then
      execute format('create policy ceo_all on public.%I for all to authenticated using (public.sl_is_ceo()) with check (public.sl_is_ceo())',t);
    end if;
  end loop; end $$;
revoke all on public.sl_secrets from anon, authenticated;

-- чтение для участников отдела
drop policy if exists sl_read on public.sl_teams;        create policy sl_read on public.sl_teams for select to authenticated using (id in (select public.sl_my_teams()));
drop policy if exists sl_read on public.sl_members;      create policy sl_read on public.sl_members for select to authenticated using (public.sl_can_see(employee_id));
drop policy if exists sl_read on public.sl_products;     create policy sl_read on public.sl_products for select to authenticated using (public.sl_my_role() is not null);
drop policy if exists sl_read on public.sl_fx_rates;     create policy sl_read on public.sl_fx_rates for select to authenticated using (public.sl_my_role() is not null);
drop policy if exists sl_read on public.sl_crm_stage_map; create policy sl_read on public.sl_crm_stage_map for select to authenticated using (public.sl_my_role() is not null);
drop policy if exists sl_read on public.sl_operations;   create policy sl_read on public.sl_operations for select to authenticated using (public.sl_can_see(employee_id));
drop policy if exists sl_read on public.sl_crm_leads;    create policy sl_read on public.sl_crm_leads for select to authenticated using (employee_id is not null and public.sl_can_see(employee_id));
drop policy if exists sl_read on public.sl_crm_lead_events; create policy sl_read on public.sl_crm_lead_events for select to authenticated using (employee_id is not null and public.sl_can_see(employee_id));
drop policy if exists sl_read on public.sl_crm_calls;    create policy sl_read on public.sl_crm_calls for select to authenticated using (employee_id is not null and public.sl_can_see(employee_id));
drop policy if exists sl_read on public.sl_tasks;        create policy sl_read on public.sl_tasks for select to authenticated using (public.sl_can_see(employee_id));
drop policy if exists sl_rop_ins on public.sl_tasks;     create policy sl_rop_ins on public.sl_tasks for insert to authenticated with check (source='internal' and public.sl_can_manage(employee_id));
drop policy if exists sl_upd on public.sl_tasks;         create policy sl_upd on public.sl_tasks for update to authenticated using (source='internal' and (public.sl_can_manage(employee_id) or employee_id=auth.uid())) with check (source='internal' and (public.sl_can_manage(employee_id) or employee_id=auth.uid()));
drop policy if exists sl_read on public.sl_plans;        create policy sl_read on public.sl_plans for select to authenticated using (scope='department' and public.sl_my_role() is not null or team_id in (select public.sl_my_teams()) or (employee_id is not null and public.sl_can_see(employee_id)));
drop policy if exists sl_read on public.sl_quality_reviews; create policy sl_read on public.sl_quality_reviews for select to authenticated using (public.sl_can_see(employee_id));
drop policy if exists sl_rop_ins on public.sl_quality_reviews; create policy sl_rop_ins on public.sl_quality_reviews for insert to authenticated with check (public.sl_can_manage(employee_id) and reviewer_id=auth.uid());
-- зарплата: только своя (РОП не видит зарплаты других)
drop policy if exists sl_own on public.sl_salary_rules;  create policy sl_own on public.sl_salary_rules for select to authenticated using (employee_id=auth.uid());
drop policy if exists sl_own on public.sl_salary_tiers;  create policy sl_own on public.sl_salary_tiers for select to authenticated using (rule_id in (select id from public.sl_salary_rules where employee_id=auth.uid()));
drop policy if exists sl_own on public.sl_bonuses;       create policy sl_own on public.sl_bonuses for select to authenticated using (employee_id=auth.uid() and status<>'draft');
drop policy if exists sl_own on public.sl_penalties;     create policy sl_own on public.sl_penalties for select to authenticated using (employee_id=auth.uid() and status<>'draft');
drop policy if exists sl_own on public.sl_advances;      create policy sl_own on public.sl_advances for select to authenticated using (employee_id=auth.uid());
drop policy if exists sl_own on public.sl_payroll_calcs; create policy sl_own on public.sl_payroll_calcs for select to authenticated using (employee_id=auth.uid());
drop policy if exists sl_own on public.sl_payments;      create policy sl_own on public.sl_payments for select to authenticated using (employee_id=auth.uid());
drop policy if exists sl_read on public.sl_payroll_periods; create policy sl_read on public.sl_payroll_periods for select to authenticated using (public.sl_my_role() is not null);
-- статус интеграций: РОП тоже видит статус (без секретов)
drop policy if exists sl_read on public.sl_integrations; create policy sl_read on public.sl_integrations for select to authenticated using (public.sl_my_role() in ('ceo','rop'));

-- =====================================================================
-- ЦЕЛОСТНОСТЬ ОПЕРАЦИЙ
-- =====================================================================
create or replace function public.sl_ops_guard() returns trigger language plpgsql security definer set search_path=public as $$
declare o sl_operations; refunded numeric; begin
  if tg_op='DELETE' then raise exception 'Финансовые операции не удаляются. Используйте отмену (status=cancelled).'; end if;
  if tg_op='UPDATE' then
    if coalesce(current_setting('sl.edit_reason', true),'') = '' then
      raise exception 'Изменение операции только через sl_edit_operation с указанием причины';
    end if;
    if new.type <> old.type then raise exception 'Тип операции менять нельзя'; end if;
    new.updated_at := now();
  end if;
  new.ext_id := btrim(new.ext_id);
  if new.team_id is null then select team_id into new.team_id from sl_members where employee_id=new.employee_id; end if;
  if new.type='refund' then
    select * into o from sl_operations where id=new.original_id for update;
    if o.id is null or o.type<>'sale' then raise exception 'Возврат должен ссылаться на продажу'; end if;
    if o.status<>'active' and new.status='active' then raise exception 'Исходная продажа отменена'; end if;
    if o.currency<>new.currency then raise exception 'Валюта возврата (%) должна совпадать с валютой продажи (%)', new.currency, o.currency; end if;
    new.employee_id := o.employee_id; new.team_id := coalesce(new.team_id,o.team_id);
    new.client_name := coalesce(new.client_name,o.client_name); new.product_name := coalesce(new.product_name,o.product_name); new.product_id := coalesce(new.product_id,o.product_id);
    if new.status='active' then
      select coalesce(sum(amount),0) into refunded from sl_operations where original_id=o.id and type='refund' and status='active' and id<>new.id;
      if refunded + new.amount > o.amount then raise exception 'Сумма возвратов (% + %) больше суммы продажи %', refunded, new.amount, o.amount; end if;
    end if;
  end if;
  if new.type='sale' and tg_op='UPDATE' and new.status='cancelled' and old.status='active'
     and exists(select 1 from sl_operations where original_id=new.id and type='refund' and status='active') then
    raise exception 'Сначала отмените возвраты по этой продаже';
  end if;
  if new.product_id is null and new.product_name is not null then
    select id into new.product_id from sl_products where name_norm=lower(btrim(new.product_name));
  end if;
  return new; end $$;
drop trigger if exists sl_ops_guard_t on public.sl_operations;
create trigger sl_ops_guard_t before insert or update or delete on public.sl_operations for each row execute function public.sl_ops_guard();

create or replace function public.sl_ops_history() returns trigger language plpgsql security definer set search_path=public as $$
begin
  insert into sl_operation_history(operation_id, old_value, new_value, changed_by, reason)
  values (new.id, to_jsonb(old), to_jsonb(new), auth.uid(), current_setting('sl.edit_reason', true));
  return new; end $$;
drop trigger if exists sl_ops_history_t on public.sl_operations;
create trigger sl_ops_history_t after update on public.sl_operations for each row execute function public.sl_ops_history();

-- история неизменна
create or replace function public.sl_immutable() returns trigger language plpgsql as $$
begin raise exception 'Запись истории нельзя изменять или удалять'; end $$;
drop trigger if exists sl_hist_immut on public.sl_operation_history;
create trigger sl_hist_immut before update or delete on public.sl_operation_history for each row execute function public.sl_immutable();
drop trigger if exists sl_rules_immut on public.sl_salary_rules;
create trigger sl_rules_immut before update or delete on public.sl_salary_rules for each row execute function public.sl_immutable();
drop trigger if exists sl_tiers_immut on public.sl_salary_tiers;
create trigger sl_tiers_immut before update or delete on public.sl_salary_tiers for each row execute function public.sl_immutable();
drop trigger if exists sl_pay_immut on public.sl_payments;
create trigger sl_pay_immut before update or delete on public.sl_payments for each row execute function public.sl_immutable();

-- =====================================================================
-- AUDIT LOG (в общий hr_audit_logs)
-- =====================================================================
create or replace function public.sl_audit_trg() returns trigger language plpgsql security definer set search_path=public as $$
declare rid text; begin
  rid := coalesce(to_jsonb(new)->>'id', to_jsonb(old)->>'id', to_jsonb(new)->>'employee_id', to_jsonb(new)->>'key', to_jsonb(old)->>'employee_id');
  insert into hr_audit_logs(actor_id, action, entity, entity_id, details)
  values (auth.uid(), 'sales.'||lower(tg_op), tg_table_name, rid,
          jsonb_build_object('old', case when tg_op<>'INSERT' then to_jsonb(old) end,
                             'new', case when tg_op<>'DELETE' then to_jsonb(new) end,
                             'reason', nullif(current_setting('sl.edit_reason', true),'')));
  return coalesce(new, old); end $$;
do $$ declare t text; begin
  foreach t in array array['sl_operations','sl_salary_rules','sl_salary_tiers','sl_bonuses','sl_penalties','sl_advances','sl_payroll_calcs','sl_payments','sl_members','sl_teams','sl_plans','sl_telegram_groups','sl_fx_rates','sl_aliases'] loop
    execute format('drop trigger if exists sl_audit_t on public.%I',t);
    execute format('create trigger sl_audit_t after insert or update or delete on public.%I for each row execute function public.sl_audit_trg()',t);
  end loop; end $$;
-- аудит интеграций без секретов: только смена статуса/настроек
drop trigger if exists sl_audit_t on public.sl_integrations;
create trigger sl_audit_t after update of config, auto_sync on public.sl_integrations for each row execute function public.sl_audit_trg();

-- =====================================================================
-- ВСПОМОГАТЕЛЬНЫЕ
-- =====================================================================
create or replace function public.sl_notify(uid uuid, ttl text, bdy text, lnk text default '#/s-dashboard') returns void language sql security definer set search_path=public as
$$ insert into hr_notifications(user_id, category, title, body, link) select uid, 'sales', ttl, bdy, lnk where uid is not null $$;
create or replace function public.sl_notify_ceo(ttl text, bdy text, lnk text default '#/s-dashboard') returns void language sql security definer set search_path=public as
$$ insert into hr_notifications(user_id, category, title, body, link) select id, 'sales', ttl, bdy, lnk from hr_profiles where role='admin' and status='active' $$;
create or replace function public.sl_log(integ text, lvl text, msg text, det jsonb default '{}') returns void language sql security definer set search_path=public as
$$ insert into sl_integration_logs(integration, level, message, details) values (integ, lvl, msg, coalesce(det,'{}')) $$;

create or replace function public.sl_setting(k text, def jsonb) returns jsonb language sql stable security definer set search_path=public as
$$ select coalesce((select value from hr_settings where key='sales.'||k), def) $$;

-- конвертация: курс на дату операции или ближайший предыдущий; null если курса нет
create or replace function public.sl_fx(amt numeric, f text, t text, d date) returns numeric language plpgsql stable security definer set search_path=public as $$
declare r numeric; begin
  if amt is null then return null; end if;
  if f=t then return amt; end if;
  select rate into r from sl_fx_rates where from_cur=f and to_cur=t and rate_date<=d order by rate_date desc limit 1;
  if r is not null then return round(amt*r,2); end if;
  select rate into r from sl_fx_rates where from_cur=t and to_cur=f and rate_date<=d order by rate_date desc limit 1;
  if r is not null then return round(amt/r,2); end if;
  return null; end $$;

create or replace function public.sl_period_bounds(p text, out d1 date, out d2 date) language sql immutable as
$$ select to_date(p||'-01','YYYY-MM-DD'), (to_date(p||'-01','YYYY-MM-DD') + interval '1 month - 1 day')::date $$;

-- поиск сотрудника по коду или таблице соответствий (не только по имени)
create or replace function public.sl_resolve_employee(txt text) returns uuid language plpgsql stable security definer set search_path=public as $$
declare n text := lower(regexp_replace(btrim(coalesce(txt,'')),'\s+',' ','g')); r uuid; c int; begin
  if n='' then return null; end if;
  select employee_id into r from sl_members where lower(code)=n and active;
  if r is not null then return r; end if;
  select a.employee_id into r from sl_aliases a join sl_members m on m.employee_id=a.employee_id and m.active where a.alias_norm=n;
  return r; end $$;

-- =====================================================================
-- РЕДАКТИРОВАНИЕ / ОТМЕНА ОПЕРАЦИИ (CEO), с историей
-- =====================================================================
create or replace function public.sl_edit_operation(p_id uuid, p_patch jsonb, p_reason text) returns public.sl_operations
language plpgsql security definer set search_path=public as $$
declare o sl_operations; begin
  if not sl_is_ceo() then raise exception 'Только CEO может изменять продажи'; end if;
  if coalesce(btrim(p_reason),'')='' then raise exception 'Укажите причину изменения'; end if;
  perform set_config('sl.edit_reason', p_reason, true);
  update sl_operations set
    employee_id = coalesce((p_patch->>'employee_id')::uuid, employee_id),
    client_name = case when p_patch ? 'client_name' then p_patch->>'client_name' else client_name end,
    client_phone = case when p_patch ? 'client_phone' then p_patch->>'client_phone' else client_phone end,
    product_name = case when p_patch ? 'product_name' then p_patch->>'product_name' else product_name end,
    product_id = case when p_patch ? 'product_name' then null else product_id end,
    amount = coalesce((p_patch->>'amount')::numeric, amount),
    currency = coalesce(p_patch->>'currency', currency),
    op_date = coalesce((p_patch->>'op_date')::date, op_date),
    crm_deal_id = case when p_patch ? 'crm_deal_id' then nullif(p_patch->>'crm_deal_id','')::bigint else crm_deal_id end,
    reason = case when p_patch ? 'reason' then p_patch->>'reason' else reason end,
    status = coalesce(p_patch->>'status', status),
    team_id = case when p_patch ? 'employee_id' then (select team_id from sl_members where employee_id=(p_patch->>'employee_id')::uuid) else team_id end
  where id=p_id returning * into o;
  if o.id is null then raise exception 'Операция не найдена'; end if;
  perform set_config('sl.edit_reason', '', true);
  return o; end $$;

-- ручная регистрация операции (CEO): продажа / Hadya / возврат
create or replace function public.sl_add_operation(p jsonb) returns public.sl_operations language plpgsql security definer set search_path=public as $$
declare o sl_operations; t text := p->>'type'; begin
  if not sl_is_ceo() then raise exception 'Только CEO регистрирует операции вручную'; end if;
  insert into sl_operations(type, ext_id, employee_id, client_name, client_phone, product_name, amount, currency, op_date, crm_deal_id, original_id, reason, source)
  values (t, coalesce(nullif(btrim(p->>'ext_id'),''), 'M-'||to_char(now(),'YYMMDDHH24MISS')||'-'||substr(gen_random_uuid()::text,1,4)),
          case when t='refund' then (select employee_id from sl_operations where id=(p->>'original_id')::uuid) else (p->>'employee_id')::uuid end,
          p->>'client_name', p->>'client_phone', p->>'product_name', (p->>'amount')::numeric,
          upper(coalesce(p->>'currency', sl_setting('base_currency','"USD"')#>>'{}')), coalesce((p->>'op_date')::date,(now() at time zone 'Asia/Tashkent')::date),
          nullif(p->>'crm_deal_id','')::bigint, nullif(p->>'original_id','')::uuid, p->>'reason', 'manual')
  returning * into o;
  return o;
exception when unique_violation then
  raise exception 'Дубликат: операция с таким ID или сделкой amoCRM уже учтена';
end $$;

-- =====================================================================
-- TELEGRAM: приём сообщения (вызывает только Edge Function через service_role)
-- =====================================================================
create or replace function public.sl_parse_amount(s text) returns numeric language plpgsql immutable as $$
declare x text := regexp_replace(coalesce(s,''), '[^0-9.,]', '', 'g'); begin
  if x='' then return null; end if;
  if x ~ ',' and x ~ '\.' then x := replace(x, ',', '');
  elsif x ~ '^\d{1,3}(,\d{3})+$' then x := replace(x, ',', '');
  else x := replace(x, ',', '.'); end if;
  if x !~ '^\d+(\.\d{1,2})?$' then return null; end if;
  return x::numeric;
exception when others then return null; end $$;

create or replace function public.sl_parse_date(s text) returns date language plpgsql immutable as $$
declare x text := btrim(coalesce(s,'')); begin
  if x ~ '^\d{4}-\d{2}-\d{2}$' then return to_date(x,'YYYY-MM-DD'); end if;
  x := regexp_replace(x, '\s*(yil|г\.?|год)$', '');
  if x ~ '^\d{1,2}[./-]\d{1,2}[./-]\d{4}$' then return to_date(regexp_replace(x,'[/-]','.','g'),'DD.MM.YYYY'); end if;
  if x ~ '^\d{1,2}[./-]\d{1,2}[./-]\d{2}$' then return to_date(regexp_replace(x,'[/-]','.','g'),'DD.MM.YY'); end if;
  return null;
exception when others then return null; end $$;

-- дополнительные поля из сообщений Alfajr (узбекский формат)
alter table public.sl_operations add column if not exists quantity int;
alter table public.sl_operations add column if not exists payment_method text;
alter table public.sl_operations add column if not exists extras text;
alter table public.sl_operations add column if not exists source_channel text;
alter table public.sl_operations add column if not exists branch text;
alter table public.sl_operations add column if not exists recipient text;
alter table public.sl_operations add column if not exists delivery text;
alter table public.sl_operations add column if not exists voucher_amount numeric(14,2);
alter table public.sl_operations add column if not exists voucher_currency text;
alter table public.sl_operations add column if not exists fingerprint text;
create index if not exists sl_ops_fp on public.sl_operations(fingerprint) where fingerprint is not null;

-- продавец: код / таблица соответствий; слова «menejer», «sotuvchi», «hadya» и т.п. отбрасываются
create or replace function public.sl_resolve_seller(txt text) returns uuid language plpgsql stable security definer set search_path=public as $$
declare r uuid; s text; begin
  r := sl_resolve_employee(txt); if r is not null then return r; end if;
  s := lower(coalesce(txt,''));
  s := regexp_replace(s, '\m(menejer|menedjer|manager|менеджер|sotuvchi|продавец|operator|оператор|hadya|hadiya|хадия|хадья)\M', ' ', 'g');
  s := btrim(regexp_replace(s, '\s+', ' ', 'g'));
  if s = '' then return null; end if;
  return sl_resolve_employee(s);
end $$;

-- сумма с валютой: «150 $», «1 500 000 so'm», «$90»
create or replace function public.sl_parse_money(s text, out amt numeric, out cur text) language plpgsql immutable as $$
declare x text := lower(coalesce(s,'')); begin
  cur := case when x ~ '(\$|usd|dollar|доллар)' then 'USD' when x ~ '(so.?m|сум|sum|uzs)' then 'UZS' else null end;
  -- берём одно число: рядом со знаком валюты («150$ 200k paynet» → 150, «270$ Vaucher:30$» → 270), иначе первое
  amt := sl_parse_amount(coalesce(
    (regexp_match(x, '(\d[\d\s.,]*?)\s*(\$|usd|dollar|доллар|so.?m|сум|sum|uzs)'))[1],
    (regexp_match(x, '\$\s*(\d[\d.,]*)'))[1],
    (regexp_match(x, '(\d[\d\s.,]*)'))[1]));
  if cur is null and amt is not null then cur := case when amt >= 10000 then 'UZS' else 'USD' end; end if;
end $$;

-- разбор и учёт одного сообщения (вызывается при приёме и при повторной обработке)
create or replace function public.sl__tg_process(p_ev uuid) returns jsonb language plpgsql security definer set search_path=public as $$
declare
  ev sl_telegram_events; ln text; head text; k text; v text; lastk text; kv jsonb := '{}'; v_kind text; fmt text;
  errs text[] := '{}'; emp uuid; who text; amt numeric; dt date; cur text; extid text; deal bigint; qty int; prod text;
  orig sl_operations; op sl_operations; allowed text[]; rop uuid; is_hadya boolean := false; vamt numeric; vcur text; fp text; mkt boolean := false;
begin
  select * into ev from sl_telegram_events where id=p_ev for update;
  foreach ln in array regexp_split_to_array(replace(coalesce(ev.raw_text,''), E'\r', ''), E'\n') loop
    ln := btrim(ln);
    if ln='' then continue; end if;
    if head is null then
      head := upper(regexp_replace(ln, '[^[:alpha:]]', '', 'g'));
      -- заголовок с припиской («Alfajr  1+1 aksiyada»): это отчёт, если ниже есть цена и продавец
      if head like 'ALFAJR%' and position(':' in ln)=0 and ev.raw_text ~* 'umumiy\s*narx' and ev.raw_text ~* 'sotuvchi' then head := 'ALFAJR'; end if;
      if position(':' in ln) > 0 and lower(ln) ~ '^\s*(joynamoz|sotuvchi|umumiy|to.?lov|mijoz|sana|vaucher|filial|istochnik)' then head := 'ALFAJR'; else continue; end if;
    end if;
    if lastk is null and position(':' in ln) = 0 then
      -- строки после заголовка без двоеточия: «Prime team» — команда, «Premium (1)» — модель
      if lower(ln) ~ '(team|jamoa|команда)' then kv := kv || jsonb_build_object('team', ln);
      elsif not kv ? 'product' then kv := kv || jsonb_build_object('product', ln); lastk := 'product';
      end if;
      continue;
    end if;
    if position(':' in ln) > 0 and position(':' in ln) <= 40 then
      k := lower(btrim(split_part(ln, ':', 1)));
      k := regexp_replace(k, '[’ʻʼ‘`''"]', '', 'g');
      k := regexp_replace(k, '\s+', ' ', 'g');
      v := btrim(substr(ln, position(':' in ln)+1));
      k := case
        when k in ('sale id','saleid','id продажи','продажа id','original sale id','id исходной продажи','исходная продажа') then 'sale_id'
        when k in ('gift id','giftid','hadya id','id подарка','id хадия') then 'gift_id'
        when k in ('refund id','refundid','id возврата') then 'refund_id'
        when k in ('operator','оператор','менеджер','sotuvchi','продавец','seller','продал','продала') then 'operator'
        when k in ('responsible','ответственный','masul','masʼul') then 'responsible'
        when k in ('client','клиент','customer','mijoz ismi','mijoz','mijoz nomi','имя','имя клиента') then 'client'
        when k in ('phone','телефон','mijoz raqami','raqam','telefon','номер клиента','номер') then 'phone'
        when k in ('product','продукт','товар','услуга','joynamoz turi','joynamoz','mahsulot','maxsulot') then 'product'
        when k in ('amount','сумма','price','цена','стоимость','umumiy narx','narx','umumiy summa','общий итог','итог') then 'amount'
        when k in ('currency','валюта') then 'currency'
        when k in ('date','дата','sana') then 'date'
        when k in ('crm deal id','crm id','deal id','сделка','id сделки','amocrm') then 'crm_deal_id'
        when k in ('reason','причина','comment','комментарий','izoh','sabab') then 'reason'
        when k in ('tolov shakli','to lov shakli','оплата','способ оплаты','payment') then 'payment'
        when k in ('qoshimcha mahsulotlar','qoshimcha mahsulot','qoshimcha maxsulot','qoshimcha maxsulotlar','дополнительно') then 'extras'
        when k in ('vaucher','vaucer','voucher','ваучер','vauchеr') then 'voucher'
        when k in ('istochnik','источник','manba','клиент из') then 'source'
        when k in ('filial','филиал') then 'branch'
        when k in ('kimga','кому') then 'recipient'
        when k in ('dostavka','доставка','yetkazib berish') then 'delivery'
        else null end;
      lastk := k;
      if k is not null and v<>'' and v<>'-' then kv := kv || jsonb_build_object(k, v); end if;
    elsif ln ~ '^\d{1,2}[./-]\d{1,2}[./-]\d{2,4}$' then
      -- дата отдельной строкой без «Sana:»
      if not kv ? 'date' then kv := kv || jsonb_build_object('date', ln); end if;
    elsif lastk is not null then
      -- продолжение предыдущего поля на новой строке (например второй номер телефона)
      kv := kv || jsonb_build_object(lastk, btrim(coalesce(kv->>lastk,'')||case when lastk='product' then ' + ' else ' ' end||ln));
    end if;
  end loop;

  -- «Umumiy narx:270$ Vaucher:30$» в одной строке
  if kv->>'amount' ~* 'vau?[cs]h?er\s*:' then
    if not kv ? 'voucher' then kv := kv || jsonb_build_object('voucher', btrim((regexp_match(kv->>'amount', 'vau?[cs]h?er\s*:\s*(.*)$', 'i'))[1])); end if;
    kv := kv || jsonb_build_object('amount', btrim(regexp_replace(kv->>'amount', '\s*vau?[cs]h?er\s*:.*$', '', 'i')));
  end if;
  fmt := case when head in ('ALFAJR','ALFAJRPREMIUM','ALFAJRPREMIUMBRAND') then 'alfajr' else 'template' end;
  v_kind := case
    when head in ('SALE','ПРОДАЖА','SAVDO') then 'sale'
    when head in ('HADYA','ХАДИЯ','HADIYA','GIFT','ПОДАРОК','SOVGA') then 'gift'
    when head in ('REFUND','ВОЗВРАТ','QAYTARISH') then 'refund'
    when fmt='alfajr' then 'sale'
    else null end;
  if v_kind is null then
    update sl_telegram_events set status='ignored', parsed=kv where id=ev.id;
    return jsonb_build_object('status','ignored','reason','not_a_sale_message','event_id',ev.id);
  end if;
  -- Hadya: «To'lov shakli: Hadya» или «Operator/Sotuvchi: Хадия»
  if v_kind='sale' and (lower(coalesce(kv->>'payment','')||' '||coalesce(kv->>'amount','')) ~ '(hadya|hadiya|хадия|хадья|sovga|подарок)'
                        or lower(coalesce(kv->>'operator','')) in ('hadya','хадия','hadiya','хадья')) then
    v_kind := 'gift'; is_hadya := true;
    if kv ? 'sale_id' and not kv ? 'gift_id' then kv := kv || jsonb_build_object('gift_id', kv->>'sale_id'); end if;
  end if;

  allowed := array(select jsonb_array_elements_text(sl_setting('currencies','["USD","UZS"]')));
  -- количество из «Premium 1 ta» / «Premium (3)»
  prod := kv->>'product';
  if prod is not null then
    -- «Premium (1)», «Premium 1ta», «Premium 4ta (2+2)», несколько строк «Premium eco(1) / Premium (1)»: количество = сумма
    if prod ~* '\d+\s*(ta|шт|sht|dona)\M' then
      select sum(x[1]::int) into qty from regexp_matches(prod, '(\d+)\s*(?:ta|шт|sht|dona)\M', 'gi') x;
    elsif prod ~ '\(\s*\d+\s*\)' then
      select sum(x[1]::int) into qty from regexp_matches(prod, '\(\s*(\d+)\s*\)', 'g') x;
    end if;
    prod := regexp_replace(prod, '\(\s*[\d\s+]+\s*\)', ' ', 'g');
    prod := regexp_replace(prod, '\d+\s*(ta|шт|sht|dona)\M', ' ', 'gi');
    prod := btrim(regexp_replace(prod, '\s+', ' ', 'g'));
    prod := btrim(regexp_replace(prod, '^\+|\+$', '', 'g'));
    prod := btrim(regexp_replace(prod, '^(joynamoz|жойнамоз)\s+', '', 'i'));
  end if;

  extid := case v_kind when 'sale' then kv->>'sale_id' when 'gift' then kv->>'gift_id' else kv->>'refund_id' end;
  if extid is null and fmt='alfajr' then extid := 'TG' || abs(ev.chat_id) || '-' || ev.message_id; end if;
  if extid is null then errs := errs || (case v_kind when 'sale' then 'Sale ID' when 'gift' then 'Gift ID' else 'Refund ID' end || ': отсутствует'); end if;

  who := case when v_kind='gift' then coalesce(kv->>'responsible', kv->>'operator') when v_kind='sale' then kv->>'operator' end;
  if v_kind='gift' and is_hadya and who is not null and lower(who) in ('hadya','хадия','hadiya','хадья') then who := kv->>'responsible'; end if;
  if v_kind='sale' and who is null then errs := errs || (case when fmt='alfajr' then 'Sotuvchi' else 'Operator' end || ': отсутствует'); end if;
  if v_kind='gift' and who is null then errs := errs || (case when fmt='alfajr' then 'Sotuvchi' else 'Responsible' end || ': нет ответственного сотрудника'); end if;
  if fmt='template' and v_kind in ('sale','gift') and kv->>'client' is null then errs := errs || 'Client: отсутствует'::text; end if;
  if prod is null and kv->>'extras' is not null and lower(kv->>'extras') !~ '^(yoq|yo.q|нет|-)$' then prod := kv->>'extras'; end if;
  if v_kind in ('sale','gift') and prod is null then errs := errs || (case when fmt='alfajr' then 'Joynamoz turi' else 'Product' end || ': отсутствует'); end if;
  if v_kind='refund' and kv->>'sale_id' is null then errs := errs || 'Sale ID (исходная продажа): отсутствует'::text; end if;

  select m.amt, m.cur into amt, cur from sl_parse_money(kv->>'amount') m;
  if kv->>'currency' is not null then
    cur := upper(btrim(kv->>'currency'));
    cur := case when cur in ('$','ДОЛЛАР','USD') then 'USD' when cur in ('СУМ','SUM','SOM','SO''M','UZS') then 'UZS' else cur end;
  end if;
  if v_kind='gift' and amt is null then amt := 0; cur := coalesce(cur, sl_setting('base_currency','"USD"')#>>'{}'); end if;
  if v_kind<>'gift' and kv->>'amount' is null then errs := errs || (case when fmt='alfajr' then 'Umumiy narx' else 'Amount' end || ': отсутствует');
  elsif amt is null or (v_kind<>'gift' and amt<=0) then errs := errs || ((case when fmt='alfajr' then 'Umumiy narx' else 'Amount' end) || ': некорректно «'||coalesce(kv->>'amount','')||'»'); end if;
  if cur is null then errs := errs || 'Currency: отсутствует'::text;
  elsif not (cur = any(allowed)) then errs := errs || ('Currency: «'||cur||'» не разрешена'); end if;

  if kv->>'voucher' is not null then
    if kv->>'voucher' ~ '\d\s*\+\s*\d' or kv->>'voucher' !~ '\d' then
      vamt := null;  -- «1+1», «aksiya» — акция, а не сумма; текст остаётся в parsed->voucher
    else
      select m.amt, m.cur into vamt, vcur from sl_parse_money(kv->>'voucher') m;
      if vamt is null then errs := errs || ('Vaucher: некорректно «'||(kv->>'voucher')||'»'); end if;
    end if;
  end if;

  -- дата продажи = день, когда отчёт отправлен в группу (так считает архив); «Sana» — если даты сообщения нет
  dt := coalesce((ev.msg_date at time zone 'Asia/Tashkent')::date, sl_parse_date(kv->>'date'));
  if kv->>'date' is null and ev.msg_date is not null then null;
  elsif kv->>'date' is null then errs := errs || (case when fmt='alfajr' then 'Sana' else 'Date' end || ': отсутствует');
  elsif dt is null or (ev.msg_date is null and sl_parse_date(kv->>'date') is null) then errs := errs || ((case when fmt='alfajr' then 'Sana' else 'Date' end) || ': некорректно «'||(kv->>'date')||'» (нужно 06.12.2026)');
  elsif dt > (now() at time zone 'Asia/Tashkent')::date + 1 then errs := errs || 'Дата в будущем'::text; end if;
  if kv->>'crm_deal_id' is not null then
    begin deal := regexp_replace(kv->>'crm_deal_id','\D','','g')::bigint; exception when others then errs := errs || 'CRM Deal ID: некорректно'::text; end;
  end if;

  -- «Marketing hadya» — подарок блогеру от маркетинга: без продавца, отдельно от продаж
  mkt := v_kind='gift' and lower(coalesce(who,'')||' '||coalesce(kv->>'payment','')) ~ '(marketing|marketolog|маркетинг|blog|блог)';
  if v_kind in ('sale','gift') and who is not null and not mkt then emp := sl_resolve_seller(who); end if;
  if v_kind='refund' and kv->>'sale_id' is not null then
    select * into orig from sl_operations where type='sale' and ext_id=btrim(kv->>'sale_id');
    if orig.id is null then errs := errs || ('Sale ID: продажа «'||(kv->>'sale_id')||'» не найдена'); else emp := orig.employee_id; end if;
  end if;

  if array_length(errs,1) > 0 then
    update sl_telegram_events set status='invalid', kind=v_kind, parsed=kv, error=array_to_string(errs,'; ') where id=ev.id;
    perform sl_log('telegram','error','Некорректное сообщение: '||array_to_string(errs,'; '), jsonb_build_object('event_id',ev.id,'message_id',ev.message_id));
    if ev.status is distinct from 'invalid' then perform sl_notify_ceo('Ошибка в сообщении о продаже', 'Сообщение '||ev.message_id||': '||array_to_string(errs,'; '), '#/s-integrations'); end if;
    if emp is not null then
      select t.rop_id into rop from sl_members m join sl_teams t on t.id=m.team_id where m.employee_id=emp;
      if rop is not null then perform sl_notify(rop, 'Ошибка в сообщении о продаже', 'Сообщение '||ev.message_id||': '||array_to_string(errs,'; '), '#/s-history'); end if;
    end if;
    return jsonb_build_object('status','invalid','errors',to_jsonb(errs),'event_id',ev.id);
  end if;

  if emp is null and not mkt then
    update sl_telegram_events set status='unknown_operator', kind=v_kind, parsed=kv || jsonb_build_object('seller', who), error='Сотрудник «'||who||'» не найден' where id=ev.id;
    perform sl_log('telegram','error','Продавец не найден: '||who, jsonb_build_object('event_id',ev.id));
    if ev.status is distinct from 'unknown_operator' then perform sl_notify_ceo('Продавец не распознан', '«'||who||'» не найден. Привяжите имя к сотруднику: Продажи → Настройки → Соответствия имён. Продажа учтётся автоматически.', '#/s-settings?tab=aliases'); end if;
    return jsonb_build_object('status','unknown_operator','event_id',ev.id,'seller',who);
  end if;

  -- защита от дублей: тот же ID, та же сделка CRM или то же содержимое, отправленное повторно
  -- повтор: тот же продавец, клиент, сумма и день (отчёт отправили второй раз, даже с правками в тексте)
  fp := md5(concat_ws('|', v_kind, emp, lower(btrim(coalesce(kv->>'client',''))), amt, cur, dt));
  if exists(select 1 from sl_operations where type=v_kind and ext_id=btrim(extid)) then
    update sl_telegram_events set status='duplicate', kind=v_kind, parsed=kv, error='Операция '||extid||' уже учтена' where id=ev.id;
    perform sl_log('telegram','warn','Дубликат: '||v_kind||' '||extid, jsonb_build_object('event_id',ev.id));
    return jsonb_build_object('status','duplicate','event_id',ev.id,'reason','same_ext_id');
  end if;
  if v_kind in ('sale','gift') and exists(select 1 from sl_operations where fingerprint=fp and status='active') then
    update sl_telegram_events set status='duplicate', kind=v_kind, parsed=kv, error='Такая же продажа уже учтена (повторное сообщение)' where id=ev.id;
    perform sl_log('telegram','warn','Дубликат по содержимому', jsonb_build_object('event_id',ev.id));
    perform sl_notify_ceo('Возможный повтор продажи', 'Сообщение '||ev.message_id||' совпадает с уже учтённой продажей и не засчитано. Если это действительно новая продажа — добавьте её вручную.', '#/s-integrations');
    return jsonb_build_object('status','duplicate','event_id',ev.id,'reason','same_content');
  end if;
  if v_kind='sale' and deal is not null and exists(select 1 from sl_operations where type='sale' and status='active' and crm_deal_id=deal) then
    update sl_telegram_events set status='duplicate', kind=v_kind, parsed=kv, error='Сделка amoCRM '||deal||' уже имеет продажу' where id=ev.id;
    perform sl_notify_ceo('Возможный двойной учёт', 'Сделка amoCRM '||deal||' уже связана с продажей. Сообщение '||ev.message_id||' не учтено.', '#/s-integrations');
    return jsonb_build_object('status','duplicate','event_id',ev.id,'reason','same_crm_deal');
  end if;

  begin
    insert into sl_operations(type, ext_id, employee_id, client_name, client_phone, product_name, amount, currency, op_date, crm_deal_id, original_id, reason, source, tg_event_id, created_by,
                              quantity, payment_method, extras, source_channel, branch, recipient, delivery, voucher_amount, voucher_currency, fingerprint)
    values (v_kind, btrim(extid), emp, kv->>'client', kv->>'phone', prod, amt, cur, dt,
            case when v_kind='sale' then deal end, orig.id, coalesce(kv->>'reason', case when mkt then 'Маркетинг: подарок блогеру' end), 'telegram', ev.id, null,
            coalesce(qty, case when v_kind in ('sale','gift') then 1 end), kv->>'payment', kv->>'extras', kv->>'source', kv->>'branch', kv->>'recipient', kv->>'delivery',
            vamt, vcur, case when v_kind in ('sale','gift') then fp end)
    returning * into op;
  exception
    when unique_violation then
      update sl_telegram_events set status='duplicate', kind=v_kind, parsed=kv, error='Дубликат (ограничение базы)' where id=ev.id;
      return jsonb_build_object('status','duplicate','event_id',ev.id,'reason','constraint');
    when others then
      update sl_telegram_events set status='invalid', kind=v_kind, parsed=kv, error=sqlerrm where id=ev.id;
      perform sl_log('telegram','error','Отклонено: '||sqlerrm, jsonb_build_object('event_id',ev.id));
      perform sl_notify_ceo('Ошибка в сообщении о продаже', 'Сообщение '||ev.message_id||': '||sqlerrm, '#/s-integrations');
      return jsonb_build_object('status','invalid','errors',jsonb_build_array(sqlerrm),'event_id',ev.id);
  end;
  update sl_telegram_events set status='accepted', kind=v_kind, parsed=kv, error=null, operation_id=op.id where id=ev.id;
  return jsonb_build_object('status','accepted','event_id',ev.id,'operation_id',op.id,'type',v_kind);
end $$;
revoke all on function public.sl__tg_process(uuid) from public, anon, authenticated;

create or replace function public.sl_tg_ingest(p jsonb) returns jsonb language plpgsql security definer set search_path=public as $$
declare v_chat bigint := (p->>'chat_id')::bigint; v_msg bigint := (p->>'message_id')::bigint; v_text text := coalesce(p->>'text','');
  v_edited boolean := coalesce((p->>'edited')::boolean,false); ev sl_telegram_events; begin
  if not exists(select 1 from sl_telegram_groups where chat_id=v_chat and active) then
    perform sl_log('telegram','warn','Сообщение из неразрешённого чата проигнорировано', jsonb_build_object('chat_id',v_chat,'chat_title',p->>'chat_title'));
    return jsonb_build_object('status','ignored','reason','chat_not_allowed');
  end if;
  update sl_integrations set last_event_at=now(), status=case when status in ('disconnected','error','not_configured') then 'connected' else status end where key='telegram';
  insert into sl_telegram_events(chat_id, message_id, update_id, from_user_id, from_name, msg_date, raw_text)
  values (v_chat, v_msg, nullif(p->>'update_id','')::bigint, nullif(p->>'from_id','')::bigint, p->>'from_name', to_timestamp(nullif(p->>'date','')::bigint), v_text)
  on conflict (chat_id, message_id) do nothing returning * into ev;
  if ev.id is null then
    select * into ev from sl_telegram_events where chat_id=v_chat and message_id=v_msg;
    if v_edited then
      -- исправленное сообщение: если оно ещё не было учтено (ошибка/не найден продавец) — обрабатываем заново
      if ev.status in ('invalid','unknown_operator','ignored') then
        update sl_telegram_events set raw_text=v_text where id=ev.id;
        return sl__tg_process(ev.id);
      end if;
      perform sl_log('telegram','warn','Сообщение отредактировано в Telegram — учтённая продажа не изменена. Исправление делает CEO в приложении.', jsonb_build_object('event_id',ev.id,'new_text',v_text));
      if ev.status='accepted' and exists(select 1 from unnest(array['umumiy\s*narx','sotuvchi','to\W?lov\s*shakli','joynamoz\s*turi']) k
        where lower(regexp_replace(coalesce(substring(ev.raw_text from '(?i)'||k||'[^\n]*'),''),'\s','','g')) is distinct from lower(regexp_replace(coalesce(substring(v_text from '(?i)'||k||'[^\n]*'),''),'\s','','g')))
      then perform sl_notify_ceo('Продажа изменена в Telegram', 'Сообщение '||v_msg||' отредактировали. В системе осталась исходная версия — при необходимости исправьте вручную.', '#/s-history'); end if;
      return jsonb_build_object('status','edited','event_id',ev.id);
    end if;
    perform sl_log('telegram','info','Повторная доставка того же сообщения — пропущено', jsonb_build_object('event_id',ev.id));
    return jsonb_build_object('status','duplicate','event_id',ev.id,'reason','same_message');
  end if;
  return sl__tg_process(ev.id);
end $$;

revoke all on function public.sl_tg_ingest(jsonb) from public, anon, authenticated;
grant execute on function public.sl_tg_ingest(jsonb) to service_role;

-- после добавления соответствия имени или кода — ранее не учтённые сообщения обрабатываются заново
create or replace function public.sl_tg_retry_unknown() returns trigger language plpgsql security definer set search_path=public as $$
declare e record; begin
  for e in select id from sl_telegram_events where status='unknown_operator' order by created_at loop
    perform sl__tg_process(e.id);
  end loop;
  return null; end $$;
drop trigger if exists sl_alias_retry_t on public.sl_aliases;
create trigger sl_alias_retry_t after insert or update on public.sl_aliases for each statement execute function public.sl_tg_retry_unknown();
drop trigger if exists sl_member_retry_t on public.sl_members;
create trigger sl_member_retry_t after insert or update of code, active on public.sl_members for each statement execute function public.sl_tg_retry_unknown();

-- =====================================================================
-- PAYROLL: правила, расчёт, утверждение, выплаты
-- =====================================================================
-- сохранить новую версию правила (старые не меняются)
create or replace function public.sl_save_salary_rule(p_emp uuid, p_from date, p_fixed numeric, p_currency text, p_tiers jsonb, p_reason text)
returns uuid language plpgsql security definer set search_path=public as $$
declare rid uuid; t jsonb; i int := 0; n int; prev_max numeric; mn numeric; mx numeric; per text; begin
  if not sl_is_ceo() then raise exception 'Только CEO меняет зарплатные правила'; end if;
  if extract(day from p_from) <> 1 then raise exception 'Правило действует с 1-го числа месяца'; end if;
  per := to_char(p_from,'YYYY-MM');
  if exists(select 1 from sl_payroll_calcs where employee_id=p_emp and period>=per and status in ('approved','paid')) then
    raise exception 'Зарплата за % или позже уже утверждена. Выберите следующий месяц.', per;
  end if;
  n := jsonb_array_length(coalesce(p_tiers,'[]'));
  if n = 0 then raise exception 'Нужен хотя бы один диапазон'; end if;
  -- проверка: без пробелов и пересечений, начинается с 0, последний без верхней границы
  for t in select value from jsonb_array_elements(p_tiers) with ordinality order by (value->>'min')::numeric loop
    mn := (t->>'min')::numeric; mx := nullif(t->>'max','')::numeric; i := i+1;
    if i=1 and mn<>0 then raise exception 'Первый диапазон должен начинаться с 0'; end if;
    if i>1 and mn<>prev_max then raise exception 'Диапазоны должны идти без пробелов и пересечений: ожидалось начало %, а указано %', prev_max, mn; end if;
    if i<n and mx is null then raise exception 'Только последний диапазон может быть без верхней границы'; end if;
    if i=n and mx is not null then raise exception 'Последний диапазон должен быть без верхней границы («и выше»)'; end if;
    if mx is not null and mx<=mn then raise exception 'Верхняя граница должна быть больше нижней'; end if;
    prev_max := mx;
  end loop;
  insert into sl_salary_rules(employee_id, effective_from, fixed_salary, currency, reason)
  -- фиксированный оклад начисляется в HR → Зарплата; в отделе продаж он всегда 0, чтобы не выплатить дважды
  values (p_emp, p_from, 0, upper(p_currency), p_reason) returning id into rid;
  insert into sl_salary_tiers(rule_id, min_amount, max_amount, rate)
  select rid, (value->>'min')::numeric, nullif(value->>'max','')::numeric, (value->>'rate')::numeric from jsonb_array_elements(p_tiers);
  perform sl_notify(p_emp, 'Обновлены условия оплаты', 'Новые условия действуют с '||to_char(p_from,'DD.MM.YYYY'), '#/s-payroll');
  return rid; end $$;

-- ядро расчёта (не сохраняет)
create or replace function public.sl__compute(p_emp uuid, p_period text) returns jsonb language plpgsql stable security definer set search_path=public as $$
declare d1 date; d2 date; r sl_salary_rules; cur text; gross numeric := 0; refs numeric := 0; net numeric; v_rate numeric := 0;
  comm numeric := 0; bon numeric := 0; pen numeric := 0; adv numeric := 0; paid numeric := 0; carry numeric := 0; earned numeric;
  warn jsonb := '[]'; rec record; v numeric; nt record; sale_ids jsonb := '[]'; ref_ids jsonb := '[]'; tiers jsonb; prev sl_payroll_calcs; prevp text;
begin
  select * into d1, d2 from sl_period_bounds(p_period);
  select * into r from sl_salary_rules where employee_id=p_emp and effective_from<=d1 order by effective_from desc, created_at desc limit 1;
  if r.id is null then
    return jsonb_build_object('status','pending','warnings',jsonb_build_array('Нет зарплатного правила на этот месяц'),'period',p_period);
  end if;
  cur := r.currency;
  for rec in select id, type, amount, currency, op_date, ext_id from sl_operations
             where employee_id=p_emp and type in ('sale','refund') and status='active' and op_date between d1 and d2 loop
    v := sl_fx(rec.amount, rec.currency, cur, rec.op_date);
    if v is null then
      warn := warn || to_jsonb('Нет курса '||rec.currency||'→'||cur||' на '||rec.op_date||' (операция '||rec.ext_id||')');
      continue;
    end if;
    if rec.type='sale' then gross := gross + v; sale_ids := sale_ids || to_jsonb(rec.id);
    else refs := refs + v; ref_ids := ref_ids || to_jsonb(rec.id); end if;
  end loop;
  net := gross - refs;
  -- процент по диапазону [min; max); применяется ко ВСЕЙ сумме Net Sales (WHOLE)
  select t.rate into v_rate from sl_salary_tiers t where t.rule_id=r.id and t.min_amount <= greatest(net,0) and (t.max_amount is null or greatest(net,0) < t.max_amount) order by t.min_amount desc limit 1;
  v_rate := coalesce(v_rate,0);
  comm := round(greatest(net,0) * v_rate / 100, 2);
  select min_amount, rate as nrate into nt from sl_salary_tiers where rule_id=r.id and min_amount > greatest(net,0) order by min_amount limit 1;
  select coalesce(jsonb_agg(jsonb_build_object('min',min_amount,'max',max_amount,'rate',rate) order by min_amount),'[]') into tiers from sl_salary_tiers where rule_id=r.id;

  for rec in select 'b' k, amount, currency, op_date from sl_bonuses where employee_id=p_emp and status='approved' and op_date between d1 and d2
             union all select 'p', amount, currency, op_date from sl_penalties where employee_id=p_emp and status='approved' and op_date between d1 and d2
             union all select 'a', amount, currency, op_date from sl_advances where employee_id=p_emp and status='active' and op_date between d1 and d2 loop
    v := sl_fx(rec.amount, rec.currency, cur, rec.op_date);
    if v is null then warn := warn || to_jsonb('Нет курса '||rec.currency||'→'||cur||' на '||rec.op_date); continue; end if;
    if rec.k='b' then bon := bon+v; elsif rec.k='p' then pen := pen+v; else adv := adv+v; end if;
  end loop;
  select coalesce(sum(amount),0) into paid from sl_payments s join sl_payroll_calcs c on c.id=s.calc_id where c.employee_id=p_emp and c.period=p_period;

  if sl_setting('negative_mode','"debt"')#>>'{}' = 'carry' then
    prevp := to_char(d1 - interval '1 month','YYYY-MM');
    select * into prev from sl_payroll_calcs where employee_id=p_emp and period=prevp and status in ('approved','paid');
    if prev.id is not null and prev.remaining < 0 and prev.currency=cur then carry := prev.remaining; end if;
  end if;

  earned := r.fixed_salary + comm + bon - pen;
  return jsonb_build_object(
    'status','calculated','period',p_period,'currency',cur,'rule_id',r.id,'rule_from',r.effective_from,
    'fixed_salary',r.fixed_salary,'gross_sales',gross,'refunds',refs,'net_sales',net,'rate',v_rate,'commission',comm,
    'bonuses',bon,'penalties',pen,'earned',earned,'carry_in',carry,'advances',adv,'paid',paid,
    'remaining', earned + carry - adv - paid,
    'next_tier_min', nt.min_amount, 'next_tier_rate', nt.nrate, 'to_next_tier', case when nt.min_amount is not null then nt.min_amount - greatest(net,0) end,
    'tiers', tiers, 'sale_ids', sale_ids, 'refund_ids', ref_ids, 'warnings', warn);
end $$;
revoke all on function public.sl__compute(uuid,text) from public, anon, authenticated;

-- предпросмотр текущего месяца: CEO или сам сотрудник
create or replace function public.sl_payroll_preview(p_emp uuid, p_period text) returns jsonb language plpgsql stable security definer set search_path=public as $$
begin
  if not (sl_is_ceo() or p_emp=auth.uid()) then raise exception 'Нет доступа к зарплате этого сотрудника'; end if;
  return sl__compute(p_emp, p_period); end $$;

-- расчёт и сохранение (CEO). Утверждённые/выплаченные периоды не пересчитываются.
create or replace function public.sl_payroll_calculate(p_period text, p_emp uuid default null) returns int language plpgsql security definer set search_path=public as $$
declare e uuid; j jsonb; n int := 0; c sl_payroll_calcs; begin
  if not sl_is_ceo() then raise exception 'Только CEO рассчитывает зарплату'; end if;
  insert into sl_payroll_periods(period) values (p_period) on conflict do nothing;
  for e in select m.employee_id from sl_members m where m.active and (p_emp is null or m.employee_id=p_emp)
           union select employee_id from sl_salary_rules where p_emp is null or employee_id=p_emp loop
    select * into c from sl_payroll_calcs where employee_id=e and period=p_period;
    if c.status in ('approved','paid') then continue; end if;
    j := sl__compute(e, p_period);
    insert into sl_payroll_calcs as x (employee_id, period, status, currency, rule_id, fixed_salary, gross_sales, refunds, net_sales, rate, commission, bonuses, penalties, earned, carry_in, advances, paid, remaining, details, warnings, calculated_at, calculated_by)
    values (e, p_period, j->>'status', coalesce(j->>'currency','USD'), (j->>'rule_id')::uuid,
      coalesce((j->>'fixed_salary')::numeric,0), coalesce((j->>'gross_sales')::numeric,0), coalesce((j->>'refunds')::numeric,0), coalesce((j->>'net_sales')::numeric,0),
      coalesce((j->>'rate')::numeric,0), coalesce((j->>'commission')::numeric,0), coalesce((j->>'bonuses')::numeric,0), coalesce((j->>'penalties')::numeric,0),
      coalesce((j->>'earned')::numeric,0), coalesce((j->>'carry_in')::numeric,0), coalesce((j->>'advances')::numeric,0), coalesce((j->>'paid')::numeric,0),
      coalesce((j->>'remaining')::numeric,0), j, coalesce(j->'warnings','[]'), now(), auth.uid())
    on conflict (employee_id, period) do update set status=excluded.status, currency=excluded.currency, rule_id=excluded.rule_id, fixed_salary=excluded.fixed_salary,
      gross_sales=excluded.gross_sales, refunds=excluded.refunds, net_sales=excluded.net_sales, rate=excluded.rate, commission=excluded.commission,
      bonuses=excluded.bonuses, penalties=excluded.penalties, earned=excluded.earned, carry_in=excluded.carry_in, advances=excluded.advances, paid=excluded.paid,
      remaining=excluded.remaining, details=excluded.details, warnings=excluded.warnings, calculated_at=now(), calculated_by=auth.uid()
      where x.status not in ('approved','paid');
    n := n+1;
  end loop;
  perform sl_notify_ceo('Payroll рассчитан', 'Период '||p_period||': рассчитано '||n||' сотрудников. Проверьте и утвердите.', '#/s-payroll');
  return n; end $$;

create or replace function public.sl_payroll_approve(p_calc uuid) returns void language plpgsql security definer set search_path=public as $$
declare c sl_payroll_calcs; begin
  if not sl_is_ceo() then raise exception 'Только CEO утверждает зарплату'; end if;
  select * into c from sl_payroll_calcs where id=p_calc for update;
  if c.status<>'calculated' then raise exception 'Утвердить можно только рассчитанную зарплату (сейчас: %)', c.status; end if;
  if jsonb_array_length(c.warnings)>0 then raise exception 'Есть предупреждения расчёта (например, нет курса валют). Исправьте и пересчитайте.'; end if;
  update sl_payroll_calcs set status='approved', approved_at=now(), approved_by=auth.uid(), approved_total=earned where id=p_calc;
  perform sl_notify(c.employee_id, 'Зарплата утверждена', 'Период '||c.period||': начислено '||c.earned||' '||c.currency||', к выплате '||c.remaining||' '||c.currency, '#/s-payroll');
end $$;

create or replace function public.sl_payroll_reopen(p_calc uuid, p_reason text) returns void language plpgsql security definer set search_path=public as $$
declare c sl_payroll_calcs; begin
  if not sl_is_ceo() then raise exception 'Только CEO'; end if;
  if coalesce(btrim(p_reason),'')='' then raise exception 'Укажите причину'; end if;
  select * into c from sl_payroll_calcs where id=p_calc for update;
  if c.status<>'approved' then raise exception 'Открыть можно только утверждённую, ещё не выплаченную зарплату'; end if;
  if exists(select 1 from sl_payments where calc_id=p_calc) then raise exception 'По периоду уже есть выплаты — переоткрыть нельзя'; end if;
  perform set_config('sl.edit_reason', p_reason, true);
  update sl_payroll_calcs set status='calculated', approved_at=null, approved_by=null, approved_total=null where id=p_calc;
  perform set_config('sl.edit_reason', '', true);
end $$;

create or replace function public.sl_payroll_pay(p_calc uuid, p_amount numeric, p_paid_at date, p_method text, p_comment text, p_idem text) returns uuid language plpgsql security definer set search_path=public as $$
declare c sl_payroll_calcs; pid uuid; begin
  if not sl_is_ceo() then raise exception 'Только CEO регистрирует выплаты'; end if;
  if p_idem is not null then select id into pid from sl_payments where idem_key=p_idem; if pid is not null then return pid; end if; end if;
  select * into c from sl_payroll_calcs where id=p_calc for update;
  if c.status not in ('approved','paid') then raise exception 'Сначала утвердите зарплату'; end if;
  if p_amount is null or p_amount<=0 then raise exception 'Сумма должна быть больше 0'; end if;
  if p_amount > c.remaining then raise exception 'Сумма % больше остатка к выплате %', p_amount, c.remaining; end if;
  insert into sl_payments(calc_id, employee_id, period, amount, currency, paid_at, method, comment, idem_key)
  values (c.id, c.employee_id, c.period, p_amount, c.currency, coalesce(p_paid_at,(now() at time zone 'Asia/Tashkent')::date), coalesce(p_method,'cash'), p_comment, p_idem) returning id into pid;
  update sl_payroll_calcs set paid=paid+p_amount, remaining=remaining-p_amount, status=case when remaining-p_amount<=0 then 'paid' else 'approved' end where id=c.id;
  perform sl_notify(c.employee_id, 'Зарегистрирована выплата', p_amount||' '||c.currency||' за '||c.period, '#/s-payroll');
  return pid; end $$;

-- бонусы / штрафы / авансы: блок изменений, если период уже утверждён (нет двойного учёта)
create or replace function public.sl_money_guard() returns trigger language plpgsql security definer set search_path=public as $$
declare per text; begin
  if tg_op='DELETE' then raise exception 'Удаление запрещено — используйте отмену с причиной'; end if;
  per := to_char(coalesce(new.op_date, old.op_date),'YYYY-MM');
  if exists(select 1 from sl_payroll_calcs where employee_id=coalesce(new.employee_id,old.employee_id) and period=per and status in ('approved','paid'))
     or (tg_op='UPDATE' and exists(select 1 from sl_payroll_calcs where employee_id=old.employee_id and period=to_char(old.op_date,'YYYY-MM') and status in ('approved','paid'))) then
    raise exception 'Зарплата за % уже утверждена — изменения запрещены', per;
  end if;
  if tg_op='UPDATE' then
    if new.amount<>old.amount or new.employee_id<>old.employee_id or new.op_date<>old.op_date or new.currency<>old.currency then
      raise exception 'Сумму, дату и сотрудника менять нельзя — отмените запись и создайте новую';
    end if;
    if new.status='cancelled' and old.status<>'cancelled' then
      if coalesce(btrim(new.cancel_reason),'')='' then raise exception 'Укажите причину отмены'; end if;
      new.cancelled_by := auth.uid(); new.cancelled_at := now();
    end if;
    if old.status='cancelled' and new.status<>'cancelled' then raise exception 'Отменённую запись восстановить нельзя'; end if;
  end if;
  return new; end $$;
do $$ declare t text; begin
  foreach t in array array['sl_bonuses','sl_penalties','sl_advances'] loop
    execute format('drop trigger if exists sl_money_guard_t on public.%I',t);
    execute format('create trigger sl_money_guard_t before insert or update or delete on public.%I for each row execute function public.sl_money_guard()',t);
  end loop; end $$;

create or replace function public.sl_money_notify() returns trigger language plpgsql security definer set search_path=public as $$
begin
  if new.status in ('approved','active') and (tg_op='INSERT' or old.status is distinct from new.status) then
    perform sl_notify(new.employee_id,
      case tg_table_name when 'sl_bonuses' then 'Начислен бонус' when 'sl_penalties' then 'Начислен штраф' else 'Зарегистрирован аванс' end,
      new.amount||' '||new.currency||coalesce(' — '||(to_jsonb(new)->>'reason'),''), '#/s-payroll');
  end if; return new; end $$;
do $$ declare t text; begin
  foreach t in array array['sl_bonuses','sl_penalties','sl_advances'] loop
    execute format('drop trigger if exists sl_money_notify_t on public.%I',t);
    execute format('create trigger sl_money_notify_t after insert or update on public.%I for each row execute function public.sl_money_notify()',t);
  end loop; end $$;

-- история изменений зарплаты (для CEO)
create or replace view public.sl_salary_history with (security_invoker=true) as
select r.id, r.employee_id, r.effective_from, r.created_at, r.created_by, r.reason,
       lag(r.fixed_salary) over w as old_fixed, r.fixed_salary as new_fixed, r.currency,
       lag(t.tiers) over w as old_tiers, t.tiers as new_tiers
from sl_salary_rules r
left join lateral (select jsonb_agg(jsonb_build_object('min',min_amount,'max',max_amount,'rate',rate) order by min_amount) tiers from sl_salary_tiers where rule_id=r.id) t on true
window w as (partition by r.employee_id order by r.effective_from, r.created_at);
grant select on public.sl_salary_history to authenticated;

-- =====================================================================
-- РЕЙТИНГ (с учётом роли)
-- =====================================================================
drop function if exists public.sl_leaderboard(date,date,text);
create or replace function public.sl_leaderboard(p_from date, p_to date, p_currency text default 'USD')
returns table(employee_id uuid, name text, team text, is_me boolean, sales_count bigint, net_sales numeric, avg_check numeric,
              leads bigint, processed bigint, conversion numeric, plan_pct numeric, quality numeric, rnk bigint, total bigint)
language plpgsql stable security definer set search_path=public as $$
#variable_conflict use_column
declare v_role text := sl_my_role(); v_pub boolean := coalesce((sl_setting('public_leaderboard','false'))::text::boolean,false); begin
  if v_role is null then raise exception 'Нет доступа к отделу продаж'; end if;
  return query
  with ppl as (
    select m.employee_id e, m.team_id from sl_members m join hr_profiles p on p.id=m.employee_id
    where m.active and m.sales_role='operator' and p.status='active'),
  s as (select o.employee_id e,
          count(*) filter (where o.type='sale') c,
          coalesce(sum(o.amount) filter (where o.type='sale'),0) - coalesce(sum(o.amount) filter (where o.type='refund'),0) net,
          coalesce(sum(o.amount) filter (where o.type='sale'),0) gross
        from sl_operations o where o.status='active' and o.currency=p_currency and o.op_date between p_from and p_to group by 1),
  l as (select employee_id e, count(*) n, count(first_contact_at) pr from sl_crm_leads
        where (created_at_crm at time zone 'Asia/Tashkent')::date between p_from and p_to group by 1),
  q as (select employee_id e, avg(score_total) a from sl_quality_reviews where reviewed_at between p_from and p_to group by 1),
  pl as (select distinct on (employee_id) employee_id e, target_amount from sl_plans
         where scope='operator' and currency=p_currency and period_start<=p_to and period_end>=p_from order by employee_id, period_start desc),
  ranked as (
    select ppl.e, ppl.team_id, coalesce(s.c,0) c, coalesce(s.net,0) net, s.gross, coalesce(l.n,0) n, coalesce(l.pr,0) pr, q.a, pl.target_amount,
           rank() over (order by coalesce(s.net,0) desc, coalesce(s.c,0) desc) rk, count(*) over () tot
    from ppl left join s on s.e=ppl.e left join l on l.e=ppl.e left join q on q.e=ppl.e left join pl on pl.e=ppl.e)
  select r.e, trim(coalesce(p.first_name,'')||' '||coalesce(p.last_name,'')), t.name, r.e=auth.uid(), r.c,
         case when v_role<>'operator' or r.e=auth.uid() then r.net end,
         case when (v_role<>'operator' or r.e=auth.uid()) and r.c>0 then round(r.gross/r.c,2) end,
         r.n, r.pr,
         case when r.n>0 then round(r.c::numeric*100/r.n,1) end,
         case when r.target_amount>0 and (v_role<>'operator' or r.e=auth.uid()) then round(r.net*100/r.target_amount,1) end,
         round(r.a,1), r.rk, r.tot
  from ranked r join hr_profiles p on p.id=r.e left join sl_teams t on t.id=r.team_id
  where v_role='ceo' or (v_role='rop' and r.e in (select sl_visible_emps())) or (v_role='operator' and (v_pub or r.e=auth.uid()))
  order by r.rk;
end $$;

-- =====================================================================
-- ЕЖЕДНЕВНЫЙ ОТЧЁТ CEO и РОП
-- =====================================================================
create or replace function public.sl_daily_report(p_day date default null) returns jsonb language plpgsql security definer set search_path=public as $$
declare d date := coalesce(p_day,(now() at time zone 'Asia/Tashkent')::date); j jsonb; txt text; t record; begin
  if auth.uid() is not null and not hr_is_admin() then raise exception 'Только CEO'; end if;
  select jsonb_build_object('date',d,
    'sales',count(*) filter (where type='sale'),'gifts',count(*) filter (where type='gift'),'refunds',count(*) filter (where type='refund'),
    'by_cur',(select coalesce(jsonb_object_agg(currency, net),'{}') from (select currency, sum(case when type='sale' then amount when type='refund' then -amount else 0 end) net from sl_operations where status='active' and op_date=d group by currency) x),
    'bot_errors',(select count(*) from sl_telegram_events where status in ('invalid','unknown_operator') and (created_at at time zone 'Asia/Tashkent')::date=d),
    'duplicates',(select count(*) from sl_telegram_events where status='duplicate' and (created_at at time zone 'Asia/Tashkent')::date=d))
  into j from sl_operations where status='active' and op_date=d;
  txt := 'Продажи: '||(j->>'sales')||', Hadya: '||(j->>'gifts')||', возвраты: '||(j->>'refunds')||', Net: '||coalesce((select string_agg(key||' '||value,', ') from jsonb_each_text(j->'by_cur')),'0')||', ошибки бота: '||(j->>'bot_errors')||', дубликаты: '||(j->>'duplicates');
  perform sl_notify_ceo('Ежедневный отчёт продаж '||to_char(d,'DD.MM'), txt, '#/s-dashboard');
  for t in select tm.id, tm.rop_id from sl_teams tm where tm.rop_id is not null and tm.active loop
    perform sl_notify(t.rop_id, 'Отчёт команды за '||to_char(d,'DD.MM'),
      (select 'Продажи: '||count(*) filter (where type='sale')||', Hadya: '||count(*) filter (where type='gift')||', возвраты: '||count(*) filter (where type='refund') from sl_operations where status='active' and op_date=d and team_id=t.id)
      ||', просроченных задач: '||(select count(*) from sl_tasks k join sl_members m on m.employee_id=k.employee_id where m.team_id=t.id and k.status='open' and k.due_at<now()), '#/s-activity');
  end loop;
  return j; end $$;
revoke all on function public.sl_daily_report(date) from public, anon;
grant execute on function public.sl_daily_report(date) to authenticated, service_role;

-- просроченные задачи -> уведомление оператору и РОП (раз в час через cron)
create or replace function public.sl_overdue_tasks_notify() returns int language plpgsql security definer set search_path=public as $$
declare k record; n int := 0; begin
  for k in select t.id, t.employee_id, t.title, tm.rop_id from sl_tasks t left join sl_members m on m.employee_id=t.employee_id left join sl_teams tm on tm.id=m.team_id
           where t.status='open' and t.due_at < now() and t.due_at > now() - interval '1 hour' loop
    perform sl_notify(k.employee_id, 'Задача просрочена', k.title, '#/s-activity');
    perform sl_notify(k.rop_id, 'Просрочена задача команды', k.title, '#/s-activity');
    n := n+1;
  end loop; return n; end $$;
revoke all on function public.sl_overdue_tasks_notify() from public, anon, authenticated;

-- =====================================================================
-- ПРАВА НА ФУНКЦИИ
-- =====================================================================
revoke all on function public.sl_edit_operation(uuid,jsonb,text), public.sl_add_operation(jsonb), public.sl_save_salary_rule(uuid,date,numeric,text,jsonb,text),
  public.sl_payroll_preview(uuid,text), public.sl_payroll_calculate(text,uuid), public.sl_payroll_approve(uuid), public.sl_payroll_reopen(uuid,text),
  public.sl_payroll_pay(uuid,numeric,date,text,text,text), public.sl_leaderboard(date,date,text) from public, anon;
grant execute on function public.sl_edit_operation(uuid,jsonb,text), public.sl_add_operation(jsonb), public.sl_save_salary_rule(uuid,date,numeric,text,jsonb,text),
  public.sl_payroll_preview(uuid,text), public.sl_payroll_calculate(text,uuid), public.sl_payroll_approve(uuid), public.sl_payroll_reopen(uuid,text),
  public.sl_payroll_pay(uuid,numeric,date,text,text,text), public.sl_leaderboard(date,date,text), public.sl_my_role() to authenticated;
revoke all on function public.sl_notify(uuid,text,text,text), public.sl_notify_ceo(text,text,text), public.sl_log(text,text,text,jsonb) from public, anon, authenticated;

-- настройки по умолчанию
insert into public.hr_settings(key,value) values
 ('sales.base_currency','"USD"'), ('sales.currencies','["USD","UZS"]'), ('sales.public_leaderboard','false'), ('sales.negative_mode','"debt"')
on conflict do nothing;

-- realtime для живого обновления дашборда
do $$ begin alter publication supabase_realtime add table public.sl_operations; exception when others then null; end $$;
do $$ begin alter publication supabase_realtime add table public.sl_integrations; exception when others then null; end $$;

-- расписание (если в проекте есть pg_cron): ежедневный отчёт 23:50 Ташкент (18:50 UTC), просроченные задачи — каждый час
do $$ begin
  create extension if not exists pg_cron;
  perform cron.unschedule(jobid) from cron.job where jobname in ('sl_daily_report','sl_overdue_tasks');
  perform cron.schedule('sl_daily_report', '50 18 * * *', 'select public.sl_daily_report()');
  perform cron.schedule('sl_overdue_tasks', '5 * * * *', 'select public.sl_overdue_tasks_notify()');
exception when others then raise notice 'pg_cron недоступен: %', sqlerrm; end $$;

-- =====================================================================
-- amoCRM: пересчёт после синхронизации (вызывает только Edge Function)
-- =====================================================================
create or replace function public.sl_crm_after_sync() returns void language plpgsql security definer set search_path=public as $$
begin
  update sl_crm_leads l set employee_id = m.employee_id from sl_members m where m.amo_user_id = l.responsible_amo_id and l.employee_id is distinct from m.employee_id;
  update sl_crm_leads l set employee_id = null where l.responsible_amo_id is not null and not exists(select 1 from sl_members m where m.amo_user_id=l.responsible_amo_id) and l.employee_id is not null;
  update sl_crm_leads l set stage = case when l.status_id=142 then 'won' when l.status_id=143 then 'lost' else coalesce(s.stage, l.stage) end
    from (select l2.amo_id, sm.stage from sl_crm_leads l2 left join sl_crm_stage_map sm on sm.pipeline_id=l2.pipeline_id and sm.status_id=l2.status_id) s
    where s.amo_id=l.amo_id;
  update sl_crm_lead_events e set from_stage = coalesce(case when e.from_status=142 then 'won' when e.from_status=143 then 'lost' end,(select stage from sl_crm_stage_map where status_id=e.from_status limit 1)),
                                  to_stage   = coalesce(case when e.to_status=142 then 'won' when e.to_status=143 then 'lost' end,(select stage from sl_crm_stage_map where status_id=e.to_status limit 1))
    where e.to_stage is null or e.from_stage is null;
  update sl_crm_lead_events e set employee_id = l.employee_id from sl_crm_leads l where l.amo_id=e.lead_id and e.employee_id is null;
  update sl_crm_calls c set employee_id = l.employee_id from sl_crm_leads l where l.amo_id=c.lead_id and c.employee_id is null;
  update sl_crm_leads l set first_contact_at = x.t from (
    select l3.amo_id, least(
      (select min(created_at_crm) from sl_crm_lead_events e where e.lead_id=l3.amo_id),
      (select min(called_at) from sl_crm_calls c where c.lead_id=l3.amo_id and c.direction='out'),
      (select min(done_at) from sl_tasks t where t.lead_id=l3.amo_id and t.status='done'),
      case when l3.stage<>'new' then l3.updated_at_crm end) t
    from sl_crm_leads l3) x
  where x.amo_id=l.amo_id and l.first_contact_at is distinct from x.t;
  update sl_crm_calls c set is_repeat = (r.rn > 1) from (select amo_id, row_number() over (partition by coalesce(lead_id::text, phone) order by called_at) rn from sl_crm_calls) r
    where r.amo_id=c.amo_id and c.is_repeat <> (r.rn > 1);
end $$;
revoke all on function public.sl_crm_after_sync() from public, anon, authenticated;
grant execute on function public.sl_crm_after_sync() to service_role;

-- сверка: выигранные сделки amoCRM без продажи из Telegram и продажи без сделки
create or replace view public.sl_reconciliation with (security_invoker=true) as
select 'won_without_sale' kind, l.amo_id deal_id, l.employee_id, l.price amount, l.closed_at::date d, l.name info
  from sl_crm_leads l where l.stage='won' and not exists(select 1 from sl_operations o where o.type='sale' and o.status='active' and o.crm_deal_id=l.amo_id)
union all
select 'sale_without_deal', o.crm_deal_id, o.employee_id, o.amount, o.op_date, o.ext_id||' · '||coalesce(o.client_name,'')
  from sl_operations o where o.type='sale' and o.status='active' and (o.crm_deal_id is null or not exists(select 1 from sl_crm_leads l where l.amo_id=o.crm_deal_id));
grant select on public.sl_reconciliation to authenticated;

-- =====================================================================
-- Расписание проверок интеграций (нужны pg_cron и pg_net).
-- Запустите после деплоя функций:  select public.sl_schedule_integrations();
-- =====================================================================
create or replace function public.sl_schedule_integrations() returns text language plpgsql security definer set search_path=public as $$
declare base text; begin
  if auth.uid() is not null and not hr_is_admin() then raise exception 'Только CEO'; end if;
  base := coalesce(sl_setting('functions_url','null')#>>'{}', '');
  if base='' then raise exception 'Сначала сохраните адрес функций (Настройки → functions_url)'; end if;
  begin create extension if not exists pg_net; exception when others then null; end;
  perform cron.unschedule(jobid) from cron.job where jobname in ('sl_tg_health','sl_amo_sync');
  perform cron.schedule('sl_tg_health', '*/5 * * * *', format($c$select net.http_post(url:=%L, headers:=jsonb_build_object('Content-Type','application/json','Authorization','Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InFoeGl1dm1la3pxZ2hkaXpma25hIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTUxOTA5NTEsImV4cCI6MjExMDc2Njk1MX0.AWZpSF1G4qTFpsti0yHMUz8b1ERqE62MDjlihgdOHRE','x-cron-key',(select value from public.sl_secrets where key='cron_key')), body:='{"action":"health"}'::jsonb)$c$, base||'/sales-telegram'));
  perform cron.schedule('sl_amo_sync', '*/15 * * * *', format($c$select net.http_post(url:=%L, headers:=jsonb_build_object('Content-Type','application/json','Authorization','Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InFoeGl1dm1la3pxZ2hkaXpma25hIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTUxOTA5NTEsImV4cCI6MjExMDc2Njk1MX0.AWZpSF1G4qTFpsti0yHMUz8b1ERqE62MDjlihgdOHRE','x-cron-key',(select value from public.sl_secrets where key='cron_key')), body:='{"action":"sync"}'::jsonb, timeout_milliseconds:=120000)$c$, base||'/sales-amocrm'));
  return 'ok';
end $$;
revoke all on function public.sl_schedule_integrations() from public, anon;
grant execute on function public.sl_schedule_integrations() to authenticated;

-- уведомление о новой задаче и о плане
create or replace function public.sl_task_notify() returns trigger language plpgsql security definer set search_path=public as $$
begin if new.source='internal' then perform sl_notify(new.employee_id, 'Новая задача', new.title, '#/s-activity'); end if; return new; end $$;
drop trigger if exists sl_task_notify_t on public.sl_tasks;
create trigger sl_task_notify_t after insert on public.sl_tasks for each row execute function public.sl_task_notify();

-- права серверной роли (Edge Functions). В некоторых проектах Supabase service_role не получает их автоматически.
do $$ declare t text; begin
  for t in select table_name from information_schema.tables where table_schema='public' and table_type='BASE TABLE' and table_name like 'sl\_%' loop
    execute format('grant select, insert, update, delete on public.%I to service_role', t);
  end loop; end $$;
grant usage, select on all sequences in schema public to service_role;
grant select on public.hr_profiles to service_role;
grant select, insert on public.hr_notifications to service_role;
grant select on public.hr_settings to service_role;
grant insert on public.hr_audit_logs to service_role;

-- подарки маркетинга (блогерам) не привязаны к продавцу
alter table public.sl_operations alter column employee_id drop not null;
