-- ALFAJR · INVENTORY & SALES CONTROL — схема базы (таблицы inv_*)
-- Supabase → проект «Дипломат» → SQL Editor → Run. Скрипт можно запускать повторно.
-- Ничего не меняет в таблицах HR (hr_*) и Продаж (sl_*): продажи Alfajr только ЧИТАЮТСЯ для сверки.

create extension if not exists pgcrypto;

-- ───────────── доступ ─────────────
create table if not exists public.inv_access(
  user_id uuid primary key references auth.users(id) on delete cascade,
  role text not null check (role in ('admin','viewer')),
  created_at timestamptz not null default now()
);
-- admin: администратор Alfajr (hr_is_admin) или назначенный здесь; viewer: только просмотр
create or replace function public.inv_role() returns text language sql stable security definer set search_path=public as $$
  select case when auth.uid() is null then null
              when coalesce(public.hr_is_admin(),false) then 'admin'
              else (select role from inv_access where user_id=auth.uid()) end $$;
create or replace function public.inv_is_admin() returns boolean language sql stable security definer set search_path=public as $$ select coalesce(public.inv_role()='admin', false) $$;
create or replace function public.inv_can_read() returns boolean language sql stable security definer set search_path=public as $$ select coalesce(public.inv_role() is not null, false) $$;

-- ───────────── справочники ─────────────
create table if not exists public.inv_categories(
  id uuid primary key default gen_random_uuid(), name text not null unique, sort int not null default 0,
  created_at timestamptz not null default now());
create table if not exists public.inv_products(
  id uuid primary key default gen_random_uuid(), category_id uuid references inv_categories(id),
  name text not null, price numeric(14,2) not null default 0 check (price>=0), unit text not null default 'шт',
  sort int not null default 0, archived boolean not null default false,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now());
create unique index if not exists inv_products_name_uq on inv_products(lower(name));
create table if not exists public.inv_price_history(
  id uuid primary key default gen_random_uuid(), product_id uuid not null references inv_products(id) on delete cascade,
  old_price numeric(14,2), new_price numeric(14,2) not null, changed_at timestamptz not null default now(), changed_by uuid);
-- соответствие названий: как товар написан в фото-отчётах и в продажах Alfajr
create table if not exists public.inv_product_aliases(
  id uuid primary key default gen_random_uuid(), product_id uuid not null references inv_products(id) on delete cascade,
  alias text not null, alias_norm text not null unique, source text not null default 'manual',
  created_at timestamptz not null default now());
create table if not exists public.inv_locations(
  id uuid primary key default gen_random_uuid(), code text not null unique, name text not null, sort int not null default 0);

-- ───────────── остатки ─────────────
create table if not exists public.inv_opening_balances(
  id uuid primary key default gen_random_uuid(), location_id uuid not null references inv_locations(id),
  product_id uuid not null references inv_products(id), qty numeric(14,2) not null check (qty>=0),
  as_of date not null, created_by uuid, created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  unique(location_id, product_id));
-- фактические пересчёты (инвентаризация в начале месяца)
create table if not exists public.inv_snapshots(
  id uuid primary key default gen_random_uuid(), count_date date not null, location_id uuid not null references inv_locations(id),
  product_id uuid not null references inv_products(id), qty numeric(14,2) not null check (qty>=0),
  created_by uuid, created_at timestamptz not null default now(), unique(count_date, location_id, product_id));

-- ───────────── отчёты из Telegram ─────────────
create table if not exists public.inv_reports(
  id uuid primary key default gen_random_uuid(),
  year int check (year between 2020 and 2100), month int check (month between 1 and 12), period int check (period between 1 and 3),
  status text not null default 'received' check (status in ('received','processing','awaiting_ai','needs_review','processed','superseded','duplicate','ignored','failed')),
  source text not null default 'telegram' check (source in ('telegram','manual')),
  chat_id bigint, chat_title text, message_id bigint, from_name text,
  tg_file_id text, tg_file_unique_id text, photo_path text, photo_sha256 text, caption text,
  sent_at timestamptz, received_at timestamptz not null default now(), processed_at timestamptz,
  version int not null default 1, replaces_id uuid references inv_reports(id), duplicate_of uuid references inv_reports(id),
  is_current boolean not null default false, has_gift_split boolean, period_source text,
  ocr_raw jsonb, ocr_model text, errors text, notes text,
  confirmed_by uuid, confirmed_at timestamptz, created_at timestamptz not null default now(),
  unique(chat_id, message_id));
create unique index if not exists inv_reports_current_uq on inv_reports(year, month, period) where is_current;
create index if not exists inv_reports_sha on inv_reports(photo_sha256);
create table if not exists public.inv_report_items(
  id uuid primary key default gen_random_uuid(), report_id uuid not null references inv_reports(id) on delete cascade,
  product_id uuid references inv_products(id), raw_name text,
  price numeric(14,2), qty_sold numeric(14,2), qty_gift numeric(14,2), qty_total numeric(14,2), amount numeric(16,2),
  uncertain text[] not null default '{}', note text, sort int not null default 0);
create index if not exists inv_report_items_rep on inv_report_items(report_id);

-- ───────────── сверка ─────────────
create table if not exists public.inv_reconciliations(
  id uuid primary key default gen_random_uuid(), year int not null, month int not null,
  run_at timestamptz not null default now(), run_by uuid, trigger text not null default 'manual',
  status text not null check (status in ('match','mismatch','incomplete')),
  periods_present int not null default 0, comparable boolean not null default true,
  matched int not null default 0, mismatched int not null default 0,
  tg_qty numeric, alf_qty numeric, tg_amount numeric, alf_amount numeric, alf_other_currency text, note text);
create table if not exists public.inv_reconciliation_items(
  id uuid primary key default gen_random_uuid(), recon_id uuid not null references inv_reconciliations(id) on delete cascade,
  product_id uuid references inv_products(id), product_name text not null,
  tg_qty numeric not null default 0, alf_qty numeric not null default 0, alf_gift_qty numeric not null default 0,
  tg_amount numeric not null default 0, alf_amount numeric not null default 0,
  diff_qty numeric not null default 0, diff_amount numeric not null default 0, is_match boolean not null);

create table if not exists public.inv_settings(key text primary key, value jsonb not null, updated_at timestamptz not null default now());
create table if not exists public.inv_audit_logs(
  id bigserial primary key, at timestamptz not null default now(), user_id uuid, action text not null,
  entity text, entity_id text, details jsonb not null default '{}');

-- ───────────── RLS ─────────────
do $$ declare t text; begin
  foreach t in array array['inv_categories','inv_products','inv_price_history','inv_product_aliases','inv_locations','inv_opening_balances','inv_snapshots','inv_reports','inv_report_items','inv_reconciliations','inv_reconciliation_items','inv_settings','inv_audit_logs','inv_access'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists inv_read on public.%I', t);
    execute format('drop policy if exists inv_write on public.%I', t);
    execute format('create policy inv_read on public.%I for select to authenticated using (public.inv_can_read())', t);
    if t not in ('inv_audit_logs','inv_price_history','inv_reconciliations','inv_reconciliation_items') then
      execute format('create policy inv_write on public.%I for all to authenticated using (public.inv_is_admin()) with check (public.inv_is_admin())', t);
    end if;
  end loop;
end $$;
-- журнал пишется только триггерами; для доступа читатель видит только себя
drop policy if exists inv_read on public.inv_access;
create policy inv_read on public.inv_access for select to authenticated using (user_id=auth.uid() or public.inv_is_admin());

-- ───────────── журнал действий ─────────────
create or replace function public.inv_audit_trg() returns trigger language plpgsql security definer set search_path=public as $$
begin
  insert into inv_audit_logs(user_id, action, entity, entity_id, details)
  values (auth.uid(), lower(tg_op), tg_table_name, coalesce((case when tg_op='DELETE' then to_jsonb(old) else to_jsonb(new) end)->>'id', (case when tg_op='DELETE' then to_jsonb(old) else to_jsonb(new) end)->>'key'),
          case when tg_op='UPDATE' then jsonb_build_object('old',to_jsonb(old),'new',to_jsonb(new)) when tg_op='DELETE' then to_jsonb(old) else to_jsonb(new) end);
  return coalesce(new, old);
end $$;
do $$ declare t text; begin
  foreach t in array array['inv_categories','inv_products','inv_product_aliases','inv_locations','inv_opening_balances','inv_snapshots','inv_reports','inv_settings','inv_access'] loop
    execute format('drop trigger if exists inv_audit on public.%I', t);
    execute format('create trigger inv_audit after insert or update or delete on public.%I for each row execute function public.inv_audit_trg()', t);
  end loop;
end $$;

-- история цен: старые отчёты хранят свою цену в inv_report_items.price, поэтому смена цены их не меняет
create or replace function public.inv_price_trg() returns trigger language plpgsql security definer set search_path=public as $$
begin
  if tg_op='INSERT' or new.price is distinct from old.price then
    insert into inv_price_history(product_id, old_price, new_price, changed_by) values (new.id, case when tg_op='UPDATE' then old.price end, new.price, auth.uid());
  end if;
  return null;
end $$;
create or replace function public.inv_touch_trg() returns trigger language plpgsql as $$ begin new.updated_at := now(); return new; end $$;
drop trigger if exists inv_price on public.inv_products;
create trigger inv_price after insert or update on public.inv_products for each row execute function public.inv_price_trg();
drop trigger if exists inv_touch on public.inv_products;
create trigger inv_touch before update on public.inv_products for each row execute function public.inv_touch_trg();

-- ───────────── помощники ─────────────
create or replace function public.inv_norm(t text) returns text language sql immutable as $$
  select regexp_replace(lower(coalesce(t,'')), '[^[:alnum:]]', '', 'g') $$;
create or replace function public.inv_period_start(y int, m int, p int) returns date language sql immutable as $$
  select make_date(y, m, case p when 1 then 1 when 2 then 11 else 21 end) $$;
create or replace function public.inv_period_end(y int, m int, p int) returns date language sql immutable as $$
  select case p when 1 then make_date(y,m,10) when 2 then make_date(y,m,20) else (make_date(y,m,1) + interval '1 month - 1 day')::date end $$;
-- поиск товара по названию (точное, затем по соответствиям)
create or replace function public.inv_match_product(t text) returns uuid language sql stable security definer set search_path=public as $$
  select coalesce(
    (select id from inv_products where inv_norm(name)=inv_norm(t) and inv_norm(t)<>'' order by archived limit 1),
    (select product_id from inv_product_aliases where alias_norm=inv_norm(t) and inv_norm(t)<>'' limit 1)) $$;

-- уведомление администраторам Alfajr (колокольчик приложения)
create or replace function public.inv_notify_admins(ttl text, bdy text) returns void language sql security definer set search_path=public as $$
  insert into hr_notifications(user_id, category, title, body, link)
  select id, 'inventory', ttl, bdy, 'inventory/' from hr_profiles where role='admin' and status='active' $$;

-- ───────────── сохранить строки отчёта (админ, одной транзакцией) ─────────────
create or replace function public.inv_save_report(p_report uuid, p jsonb) returns jsonb language plpgsql security definer set search_path=public as $$
declare r inv_reports; it jsonb; n int := 0; begin
  if not inv_is_admin() then raise exception 'Нет доступа'; end if;
  select * into r from inv_reports where id=p_report for update;
  if r.id is null then raise exception 'Отчёт не найден'; end if;
  update inv_reports set year=(p->>'year')::int, month=(p->>'month')::int, period=(p->>'period')::int,
    has_gift_split=coalesce((p->>'has_gift_split')::boolean,false), notes=p->>'notes',
    period_source=case when (p->>'year')::int is distinct from r.year or (p->>'month')::int is distinct from r.month or (p->>'period')::int is distinct from r.period then 'admin' else period_source end
  where id=p_report;
  delete from inv_report_items where report_id=p_report;
  for it in select * from jsonb_array_elements(coalesce(p->'items','[]')) loop
    n := n+1;
    insert into inv_report_items(report_id, product_id, raw_name, price, qty_sold, qty_gift, qty_total, amount, uncertain, note, sort)
    values (p_report, nullif(it->>'product_id','')::uuid, it->>'raw_name', nullif(it->>'price','')::numeric, nullif(it->>'qty_sold','')::numeric,
            nullif(it->>'qty_gift','')::numeric, nullif(it->>'qty_total','')::numeric, nullif(it->>'amount','')::numeric,
            coalesce(array(select jsonb_array_elements_text(it->'uncertain')),'{}'), it->>'note', n);
  end loop;
  return jsonb_build_object('ok',true,'items',n);
end $$;

-- ───────────── подтвердить отчёт (сделать действующей версией периода) ─────────────
create or replace function public.inv_confirm_report(p_report uuid, p_by_system boolean default false) returns jsonb language plpgsql security definer set search_path=public as $$
declare r inv_reports; prev inv_reports; bad int; begin
  -- вызов с сервера (service role, без пользователя) разрешён только как системный; пользователь — только админ
  if auth.uid() is null and not p_by_system then raise exception 'Нет доступа'; end if;
  if auth.uid() is not null and not inv_is_admin() then raise exception 'Нет доступа'; end if;
  select * into r from inv_reports where id=p_report for update;
  if r.id is null then raise exception 'Отчёт не найден'; end if;
  if r.year is null or r.month is null or r.period is null then raise exception 'Не указан период отчёта'; end if;
  if r.status in ('duplicate','ignored') then raise exception 'Дубликат нельзя подтвердить'; end if;
  select count(*) into bad from inv_report_items where report_id=p_report and (product_id is null or cardinality(uncertain)>0);
  if bad>0 then raise exception 'Есть непроверенные ячейки или неизвестные товары: %', bad; end if;
  if not exists(select 1 from inv_report_items where report_id=p_report) then raise exception 'В отчёте нет строк'; end if;
  select * into prev from inv_reports where year=r.year and month=r.month and period=r.period and is_current and id<>r.id for update;
  if prev.id is not null then
    update inv_reports set is_current=false, status='superseded' where id=prev.id;
    update inv_reports set replaces_id=prev.id, version=greatest(version, prev.version+1) where id=r.id;
  end if;
  update inv_reports set is_current=true, status='processed', processed_at=coalesce(processed_at, now()),
    confirmed_by=auth.uid(), confirmed_at=now() where id=r.id;
  -- после третьего отчёта месяца — автоматическая сверка (один раз в месяц, после последнего отчёта)
  if (select count(*) from inv_reports where year=r.year and month=r.month and is_current)=3 then
    perform inv_run_reconciliation(r.year, r.month, case when p_by_system then 'auto' else 'confirm' end);
  end if;
  return jsonb_build_object('ok',true,'replaced',prev.id);
end $$;

-- ───────────── месячная сверка: отчёты Telegram vs продажи Alfajr ─────────────
create or replace function public.inv_run_reconciliation(p_year int, p_month int, p_trigger text default 'manual') returns uuid language plpgsql security definer set search_path=public as $$
declare rid uuid; d1 date := make_date(p_year,p_month,1); d2 date := (make_date(p_year,p_month,1)+interval '1 month - 1 day')::date;
  np int; split_all boolean; m int; mm int; other text; begin
  if auth.uid() is not null and not inv_is_admin() then raise exception 'Нет доступа'; end if;
  select count(*), coalesce(bool_and(coalesce(has_gift_split,false)),false) into np, split_all
    from inv_reports where year=p_year and month=p_month and is_current;
  insert into inv_reconciliations(year, month, run_by, trigger, status, periods_present, comparable)
  values (p_year, p_month, auth.uid(), p_trigger, 'incomplete', np, split_all) returning id into rid;

  with tg as (
    select i.product_id, sum(case when r.has_gift_split then coalesce(i.qty_sold,0) else coalesce(i.qty_total, i.qty_sold, 0) end) q,
           sum(coalesce(i.amount, coalesce(i.qty_sold, i.qty_total, 0)*coalesce(i.price,0))) a
    from inv_reports r join inv_report_items i on i.report_id=r.id
    where r.year=p_year and r.month=p_month and r.is_current and i.product_id is not null group by 1),
  ops as (select o.*, inv_match_product(o.product_name) pid from sl_operations o
          where o.status='active' and o.op_date between d1 and d2 and o.type in ('sale','gift','refund')),
  alf as (
    select pid product_id,
      sum(case when type='sale' then coalesce(quantity,1) when type='refund' then -coalesce(quantity,1) else 0 end) q,
      sum(case when type='gift' then coalesce(quantity,1) else 0 end) g,
      sum(case when currency='USD' then case when type='sale' then amount when type='refund' then -amount else 0 end else 0 end) a
    from ops where pid is not null group by 1),
  allp as (select product_id from tg union select product_id from alf)
  insert into inv_reconciliation_items(recon_id, product_id, product_name, tg_qty, alf_qty, alf_gift_qty, tg_amount, alf_amount, diff_qty, diff_amount, is_match)
  select rid, p.product_id, pr.name, coalesce(tg.q,0), coalesce(alf.q,0), coalesce(alf.g,0), coalesce(tg.a,0), coalesce(alf.a,0),
         coalesce(tg.q,0)-coalesce(alf.q,0), coalesce(tg.a,0)-coalesce(alf.a,0),
         coalesce(tg.q,0)=coalesce(alf.q,0) and abs(coalesce(tg.a,0)-coalesce(alf.a,0))<0.01
  from allp p join inv_products pr on pr.id=p.product_id left join tg on tg.product_id=p.product_id left join alf on alf.product_id=p.product_id;

  -- продажи Alfajr, товар которых не сопоставлен — отдельной строкой, чтобы ничего не потерялось
  insert into inv_reconciliation_items(recon_id, product_id, product_name, tg_qty, alf_qty, alf_gift_qty, tg_amount, alf_amount, diff_qty, diff_amount, is_match)
  select rid, null, 'Не сопоставлено: '||coalesce(o.product_name,'—'), 0,
         sum(case when o.type='sale' then coalesce(o.quantity,1) when o.type='refund' then -coalesce(o.quantity,1) else 0 end),
         sum(case when o.type='gift' then coalesce(o.quantity,1) else 0 end), 0,
         sum(case when o.currency='USD' then case when o.type='sale' then o.amount when o.type='refund' then -o.amount else 0 end else 0 end),
         -sum(case when o.type='sale' then coalesce(o.quantity,1) when o.type='refund' then -coalesce(o.quantity,1) else 0 end),
         -sum(case when o.currency='USD' then case when o.type='sale' then o.amount when o.type='refund' then -o.amount else 0 end else 0 end), false
  from sl_operations o where o.status='active' and o.op_date between d1 and d2 and o.type in ('sale','gift','refund') and inv_match_product(o.product_name) is null
  group by o.product_name;

  select string_agg(distinct currency, ', ') into other from sl_operations
   where status='active' and op_date between d1 and d2 and type in ('sale','refund') and currency<>'USD';
  select count(*) filter (where is_match), count(*) filter (where not is_match) into m, mm from inv_reconciliation_items where recon_id=rid;
  update inv_reconciliations set matched=m, mismatched=mm,
    status=case when np<3 then 'incomplete' when mm=0 then 'match' else 'mismatch' end,
    tg_qty=(select sum(tg_qty) from inv_reconciliation_items where recon_id=rid),
    alf_qty=(select sum(alf_qty) from inv_reconciliation_items where recon_id=rid),
    tg_amount=(select sum(tg_amount) from inv_reconciliation_items where recon_id=rid),
    alf_amount=(select sum(alf_amount) from inv_reconciliation_items where recon_id=rid),
    alf_other_currency=other,
    note=concat_ws(' ', case when np<3 then 'Получено отчётов: '||np||' из 3.' end,
                        case when not split_all then 'В отчётах нет раздельных продаж и подарков: сравнивается общее количество, полноценная сверка продаж невозможна.' end,
                        case when other is not null then 'Продажи в '||other||' не входят в сумму (сравнение сумм в USD).' end)
  where id=rid;
  if p_trigger<>'manual' then
    perform inv_notify_admins('Сверка за '||to_char(d1,'MM.YYYY'),
      case when mm=0 and np=3 then 'Все товары совпали с продажами Alfajr.' else 'Расхождений: '||mm||'. Откройте «Сверка».' end);
  end if;
  return rid;
end $$;

-- ───────────── «Отчёт не получен» (ежедневно) ─────────────
create or replace function public.inv_check_missing() returns int language plpgsql security definer set search_path=public as $$
declare today date := (now() at time zone 'Asia/Tashkent')::date; d date; y int; m int; p int; k text; n int := 0; s date; begin
  -- последние 6 периодов, закончившиеся не позже чем 2 дня назад
  for i in 0..5 loop
    d := today - 3 - i*10;
    y := extract(year from d); m := extract(month from d);
    p := case when extract(day from d)<=10 then 1 when extract(day from d)<=20 then 2 else 3 end;
    if inv_period_end(y,m,p) > today-2 then continue; end if;
    s := (select min(as_of) from inv_opening_balances);
    if s is null or inv_period_end(y,m,p) < s then continue; end if;
    if exists(select 1 from inv_reports where year=y and month=m and period=p and status not in ('duplicate','ignored')) then continue; end if;
    k := format('missing_notified.%s-%s-%s', y, m, p);
    if exists(select 1 from inv_settings where key=k) then continue; end if;
    insert into inv_settings(key,value) values (k, to_jsonb(now()));
    perform inv_notify_admins('Отчёт не получен', format('Отчёт за %s не пришёл в Telegram.',
      case p when 1 then '1–10' when 2 then '11–20' else '21–'||extract(day from inv_period_end(y,m,p)) end||' '||to_char(make_date(y,m,1),'MM.YYYY')));
    n := n+1;
  end loop;
  return n;
end $$;

-- права на функции
revoke all on function public.inv_run_reconciliation(int,int,text) from public, anon;
revoke all on function public.inv_confirm_report(uuid,boolean) from public, anon;
revoke all on function public.inv_save_report(uuid,jsonb) from public, anon;
revoke all on function public.inv_check_missing() from public, anon, authenticated;
revoke all on function public.inv_notify_admins(text,text) from public, anon, authenticated;
grant execute on function public.inv_run_reconciliation(int,int,text), public.inv_confirm_report(uuid,boolean), public.inv_save_report(uuid,jsonb), public.inv_role(), public.inv_match_product(text) to authenticated;

-- ───────────── хранилище фото отчётов (закрытое) ─────────────
insert into storage.buckets(id, name, public) values ('inv-reports','inv-reports',false) on conflict (id) do nothing;
drop policy if exists inv_photos_read on storage.objects;
create policy inv_photos_read on storage.objects for select to authenticated using (bucket_id='inv-reports' and public.inv_can_read());
drop policy if exists inv_photos_write on storage.objects;
create policy inv_photos_write on storage.objects for insert to authenticated with check (bucket_id='inv-reports' and public.inv_is_admin());

-- внутренний ключ для вызова inv-reports из sales-telegram (хранится только на сервере)
insert into sl_secrets(key, value) values ('inv_internal_key', encode(gen_random_bytes(24),'hex')) on conflict (key) do nothing;

-- ───────────── стартовые данные: места хранения и товары с фото Excel ─────────────
insert into inv_locations(code,name,sort) values ('sklad','Склад',1),('ofis','Офис',2),('ekolit','Эколит',3),('tsum','ЦУМ',4),('arka','Арка',5)
on conflict (code) do nothing;
insert into inv_categories(name,sort) values ('Категория 1',1),('Категория 2',2) on conflict (name) do nothing;
insert into inv_products(category_id,name,price,sort)
select c.id, v.n, v.p, v.s from (values
  ('Категория 1','Premium',25,1),('Категория 1','Premium ECO',33,2),('Категория 1','Premium BIG',32,3),('Категория 1','Premium Kids',20,4),
  ('Категория 1','Premium Pluse',40,5),('Категория 1','Luxury',40,6),('Категория 1','Décor katta',40,7),('Категория 1','Decot kichik',31,8),
  ('Категория 2','CAVERO X',25,9),('Категория 2','EXOTICA',90,10),('Категория 2','Butun teri',85,11),('Категория 2','Grammofon',400,12)
) v(c,n,p,s) join inv_categories c on c.name=v.c
where not exists(select 1 from inv_products x where lower(x.name)=lower(v.n));

-- ───────────── расписание: проверка пропущенных отчётов в 10:00 по Ташкенту ─────────────
do $$ begin
  if exists(select 1 from pg_extension where extname='pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname='inv_check_missing';
    perform cron.schedule('inv_check_missing', '0 5 * * *', 'select public.inv_check_missing()');
  end if;
end $$;
