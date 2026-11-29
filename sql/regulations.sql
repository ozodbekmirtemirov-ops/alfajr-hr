-- A3 · Regulations: acknowledgment for employees who received a regulation via their department
-- (employees cannot insert assignment rows themselves). Idempotent.
create or replace function public.hr_ack_regulation(rid uuid) returns void language plpgsql security definer set search_path=public as $$
begin
  if auth.uid() is null then raise exception 'not allowed'; end if;
  update hr_regulation_assignments set acknowledged_at=now()
    where regulation_id=rid and employee_id=auth.uid() and acknowledged_at is null;
  if found then return; end if;
  if exists(select 1 from hr_regulation_assignments where regulation_id=rid and employee_id=auth.uid()) then return; end if;
  if not exists(select 1 from hr_regulation_assignments a where a.regulation_id=rid and a.department_id is not null and a.department_id=hr_my_dept()) then
    raise exception 'not allowed';
  end if;
  insert into hr_regulation_assignments(regulation_id,employee_id,acknowledged_at) values(rid,auth.uid(),now());
end $$;
grant execute on function public.hr_ack_regulation(uuid) to authenticated;
