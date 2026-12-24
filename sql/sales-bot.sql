-- =====================================================================
-- Alfajr Sales Bot v2: распознавание продавца по имени, привязка Telegram,
-- привязка неизвестного продавца прямо из бота (CEO), личные сообщения.
-- Запускать после sql/sales.sql. Повторный запуск безопасен.
-- =====================================================================

-- Telegram-аккаунты сотрудников (подтверждены номером телефона через «Поделиться контактом»)
create table if not exists public.hr_tg_links(
  tg_user_id bigint primary key,
  employee_id uuid not null unique references public.hr_profiles(id) on delete cascade,
  tg_username text,
  created_at timestamptz not null default now());
alter table public.hr_tg_links enable row level security;
drop policy if exists hr_tg_links_admin on public.hr_tg_links;
create policy hr_tg_links_admin on public.hr_tg_links for select to authenticated
  using (exists(select 1 from hr_profiles p where p.id=auth.uid() and p.role='admin') or employee_id=auth.uid());

-- нормализация имени: регистр, пробелы, разные апострофы (O‘ktamova = O'ktamova)
create or replace function public.sl_norm_name(t text) returns text language sql immutable as
$$ select lower(btrim(regexp_replace(regexp_replace(replace(coalesce(t,''),'@',''), '[‘’`ʻʼ´]', '''', 'g'), '\s+', ' ', 'g'))) $$;

-- поиск по имени/фамилии сотрудника: «Iroda», «Ochilova», «Iroda Ochilova», «Ochilova Iroda».
-- Сначала точное совпадение, затем похожее написание (Poshshojon ≈ Poshshajon: o/a, x/h, q/k, двойные буквы, 1–2 опечатки).
-- Возвращает сотрудника, только если подходящий ОДИН — двух похожих не угадываем, а спрашиваем CEO в боте.
create extension if not exists fuzzystrmatch with schema extensions;
-- кириллица → латиница (Адолат → adolat, Абдулазиз → abdulaziz)
create or replace function public.sl_translit(t text) returns text language sql immutable as $$
  select translate(
    replace(replace(replace(replace(replace(replace(replace(replace(lower(coalesce(t,'')),
      'ш','sh'),'щ','sh'),'ч','ch'),'ё','yo'),'ю','yu'),'я','ya'),'ц','ts'),'ж','j'),
    'абвгдезийклмнопрстуфхыэўқғҳъь', 'abvgdeziyklmnoprstufxieoqgh') $$;
create or replace function public.sl_name_key(t text) returns text language sql immutable as
$$ select translate(regexp_replace(replace(sl_translit(sl_norm_name(t)), '''', ''), '(.)\1+', '\1', 'g'), 'oxq', 'ahk') $$;
create or replace function public.sl_resolve_by_name(txt text) returns uuid language plpgsql stable security definer set search_path=public, extensions as $$
declare n text := sl_norm_name(txt); r uuid; cnt int; best int; begin
  if n = '' then return null; end if;
  -- 1) точно
  select count(*), min(p.id::text)::uuid into cnt, r from hr_profiles p
   where p.role='employee' and coalesce(p.status,'active')='active'
     and (n in (sl_norm_name(p.first_name), sl_norm_name(p.last_name),
               sl_norm_name(p.first_name||' '||p.last_name), sl_norm_name(p.last_name||' '||p.first_name))
          or sl_name_key(n) in (sl_name_key(p.first_name), sl_name_key(p.last_name), sl_name_key(p.first_name||' '||p.last_name)));
  if cnt = 1 then return r; end if;
  if cnt > 1 then return null; end if;
  -- 2) похоже: каждое слово сообщения против имени и фамилии.
  -- Допуск зависит от длины слова: до 5 букв — 1 отличие, 6–8 — 2, от 9 — 3 («rakhimjanofff» ≈ Rahimjonov)
  with c as (
    select p.id, levenshtein(sl_name_key(w), sl_name_key(nm)) d, length(sl_name_key(w)) wl
      from hr_profiles p, unnest(string_to_array(n, ' ') || replace(n, ' ', '')) w,
           unnest(array[p.first_name, p.last_name] || regexp_split_to_array(regexp_replace(p.first_name, '([a-z])([A-Z])', '\1 \2', 'g'), ' ')) nm
     where p.role='employee' and coalesce(p.status,'active')='active' and length(w) >= 4 and nm is not null),
  ok as (select id, min(d) d from c where d <= case when wl >= 9 then 3 when wl >= 6 then 2 else 1 end group by id),
  m as (select min(d) b from ok)
  select m.b, (select count(*) from ok where ok.d=m.b), (select min(ok.id::text) from ok where ok.d=m.b)::uuid
    into best, cnt, r from m;
  if best is not null and cnt = 1 then return r; end if;
  return null; end $$;

-- продавец: код → соответствия имён → имя/фамилия из HR (и то же без слов «menejer», «sotuvchi»…)
create or replace function public.sl_resolve_seller(txt text) returns uuid language plpgsql stable security definer set search_path=public as $$
declare r uuid; s text; begin
  r := sl_resolve_employee(txt); if r is not null then return r; end if;
  s := lower(coalesce(txt,''));
  s := regexp_replace(s, '\m(menejer|menedjer|manager|менеджер|sotuvchi|продавец|operator|оператор|hadya|hadiya|хадия|хадья)\M', ' ', 'g');
  s := btrim(regexp_replace(s, '\s+', ' ', 'g'));
  if s = '' then return null; end if;
  r := sl_resolve_employee(s); if r is not null then return r; end if;
  r := sl_resolve_by_name(s); if r is not null then return r; end if;
  return sl_resolve_by_name(txt);
end $$;

-- сотрудник, найденный по имени, становится участником отдела продаж автоматически
-- (иначе sl_resolve_employee его не видит в следующий раз)
create or replace function public.sl_ensure_member(p_emp uuid) returns void language sql security definer set search_path=public as
$$ insert into sl_members(employee_id, sales_role, active) values (p_emp, 'operator', true)
   on conflict (employee_id) do update set active=true where sl_members.active=false $$;

create or replace function public.sl_name_alias_t() returns trigger language plpgsql security definer set search_path=public as $$
declare who text; begin
  if new.status='accepted' then
    who := coalesce(new.parsed->>'operator', new.parsed->>'responsible');
    if who is not null and sl_resolve_employee(who) is null then
      declare e uuid := sl_resolve_by_name(who); begin
        if e is not null then
          perform sl_ensure_member(e);
          insert into sl_aliases(employee_id, alias) values (e, btrim(who)) on conflict (alias_norm) do nothing;
        end if; end;
    end if;
  end if;
  return null; end $$;
drop trigger if exists sl_name_alias_t on public.sl_telegram_events;
create trigger sl_name_alias_t after update of status on public.sl_telegram_events
  for each row when (new.status='accepted') execute function public.sl_name_alias_t();

-- ---------- функции для бота (только service_role) ----------

-- привязка Telegram по номеру телефона из контакта
create or replace function public.sl_bot_link_phone(p_tg bigint, p_phone text, p_username text) returns jsonb language plpgsql security definer set search_path=public as $$
declare d text := regexp_replace(coalesce(p_phone,''),'\D','','g'); p hr_profiles; begin
  if length(d) >= 9 then d := right(d, 9); else return jsonb_build_object('ok',false,'reason','bad_phone'); end if;
  select * into p from hr_profiles where right(regexp_replace(coalesce(phone,''),'\D','','g'),9)=d and coalesce(status,'active')='active' limit 1;
  if p.id is null then return jsonb_build_object('ok',false,'reason','not_found'); end if;
  delete from hr_tg_links where employee_id=p.id or tg_user_id=p_tg;
  insert into hr_tg_links(tg_user_id, employee_id, tg_username) values (p_tg, p.id, p_username);
  return jsonb_build_object('ok',true,'name',p.first_name||' '||p.last_name,'role',p.role);
end $$;

-- Telegram-id администраторов (CEO), привязавших бота
create or replace function public.sl_bot_admin_chats() returns setof bigint language sql stable security definer set search_path=public as
$$ select l.tg_user_id from hr_tg_links l join hr_profiles p on p.id=l.employee_id where p.role='admin' and coalesce(p.status,'active')='active' $$;

-- является ли пользователь Telegram администратором
create or replace function public.sl_bot_is_admin(p_tg bigint) returns boolean language sql stable security definer set search_path=public as
$$ select exists(select 1 from hr_tg_links l join hr_profiles p on p.id=l.employee_id where l.tg_user_id=p_tg and p.role='admin') $$;

-- кандидаты для привязки: сначала отдел продаж, потом остальные сотрудники
create or replace function public.sl_bot_candidates() returns table(id uuid, name text, pos text) language sql stable security definer set search_path=public as
$$ select p.id, p.first_name||' '||p.last_name, coalesce(p.position,'')
     from hr_profiles p left join sl_members m on m.employee_id=p.id
    where p.role='employee' and coalesce(p.status,'active')='active'
    order by (m.active is true) desc, (p.position ilike '%sotuv%' or p.position ilike '%продаж%' or p.position ilike '%ROP%') desc, p.first_name $$;

-- CEO привязал имя из сообщения к сотруднику: создаём соответствие, сотрудник становится участником продаж,
-- триггер sl_alias_retry_t сам перепроводит все «продавец не найден»
create or replace function public.sl_bot_link_alias(p_tg bigint, p_event uuid, p_emp uuid) returns jsonb language plpgsql security definer set search_path=public as $$
declare who text; nm text; st text; begin
  if not sl_bot_is_admin(p_tg) then return jsonb_build_object('ok',false,'reason','forbidden'); end if;
  select parsed->>'seller' into who from sl_telegram_events where id=p_event;
  if who is null or btrim(who)='' then return jsonb_build_object('ok',false,'reason','no_event'); end if;
  select first_name||' '||last_name into nm from hr_profiles where id=p_emp;
  if nm is null then return jsonb_build_object('ok',false,'reason','no_employee'); end if;
  perform sl_ensure_member(p_emp);
  insert into sl_aliases(employee_id, alias) values (p_emp, btrim(who))
    on conflict (alias_norm) do update set employee_id=excluded.employee_id;
  select status into st from sl_telegram_events where id=p_event;
  return jsonb_build_object('ok',true,'seller',who,'name',nm,'status',st);
end $$;

revoke all on function public.sl_bot_link_phone(bigint,text,text), public.sl_bot_admin_chats(), public.sl_bot_is_admin(bigint),
  public.sl_bot_candidates(), public.sl_bot_link_alias(bigint,uuid,uuid) from public, anon, authenticated;
grant execute on function public.sl_bot_link_phone(bigint,text,text), public.sl_bot_admin_chats(), public.sl_bot_is_admin(bigint),
  public.sl_bot_candidates(), public.sl_bot_link_alias(bigint,uuid,uuid) to service_role;

-- сразу перепровести уже накопившиеся «продавец не найден» (теперь имена ищутся и по HR)
do $$ declare e record; begin
  for e in select id from sl_telegram_events where status='unknown_operator' order by created_at loop perform sl__tg_process(e.id); end loop;
end $$;

-- внутренние функции: не вызываются из браузера
revoke all on function public.sl_ensure_member(uuid), public.sl_resolve_by_name(text), public.sl_resolve_seller(text), public.sl_resolve_employee(text) from public, anon, authenticated;
grant execute on function public.sl_ensure_member(uuid), public.sl_resolve_by_name(text), public.sl_resolve_seller(text), public.sl_resolve_employee(text) to service_role;
