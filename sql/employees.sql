-- A1 (m-employees): let any staff member upload/replace ONLY their own profile photo photos/<uid>.jpg in bucket hr-files
drop policy if exists hr_files_own_photo_ins on storage.objects;
create policy hr_files_own_photo_ins on storage.objects for insert to authenticated
  with check (bucket_id='hr-files' and name = 'photos/' || auth.uid()::text || '.jpg');
drop policy if exists hr_files_own_photo_upd on storage.objects;
create policy hr_files_own_photo_upd on storage.objects for update to authenticated
  using (bucket_id='hr-files' and name = 'photos/' || auth.uid()::text || '.jpg')
  with check (bucket_id='hr-files' and name = 'photos/' || auth.uid()::text || '.jpg');
