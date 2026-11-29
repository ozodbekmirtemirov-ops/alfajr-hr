-- A6 · Office cameras: lets the camera agent overwrite its own "<camera_id>/latest.jpg" preview frame.
-- Storage upsert (x-upsert: true) needs SELECT + UPDATE on the existing object. Restricted to latest.jpg only,
-- so the agent account still cannot read or modify event snapshots. Idempotent.
drop policy if exists hr_snap_cam_latest_sel on storage.objects;
create policy hr_snap_cam_latest_sel on storage.objects for select to authenticated
  using (bucket_id='hr-snapshots' and public.hr_is_camera() and name like '%/latest.jpg');
drop policy if exists hr_snap_cam_latest_upd on storage.objects;
create policy hr_snap_cam_latest_upd on storage.objects for update to authenticated
  using (bucket_id='hr-snapshots' and public.hr_is_camera() and name like '%/latest.jpg')
  with check (bucket_id='hr-snapshots' and public.hr_is_camera() and name like '%/latest.jpg');
-- retention purge only by admins
revoke execute on function public.hr_purge_expired() from public, anon;
grant execute on function public.hr_purge_expired() to authenticated;
