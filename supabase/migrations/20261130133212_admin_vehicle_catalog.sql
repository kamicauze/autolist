begin;

-- Match the application admin guard for catalog creation and editing.
alter policy "Only admins can insert car makes" on public.car_makes
  to authenticated
  with check (exists (
    select 1 from public.profiles
    where id = (select auth.uid()) and role in ('admin', 'super_admin')
  ));

alter policy "Only admins can update car makes" on public.car_makes
  to authenticated
  using (exists (
    select 1 from public.profiles
    where id = (select auth.uid()) and role in ('admin', 'super_admin')
  ))
  with check (exists (
    select 1 from public.profiles
    where id = (select auth.uid()) and role in ('admin', 'super_admin')
  ));

alter policy "Only admins can insert car models" on public.car_models
  to authenticated
  with check (exists (
    select 1 from public.profiles
    where id = (select auth.uid()) and role in ('admin', 'super_admin')
  ));

alter policy "Only admins can update car models" on public.car_models
  to authenticated
  using (exists (
    select 1 from public.profiles
    where id = (select auth.uid()) and role in ('admin', 'super_admin')
  ))
  with check (exists (
    select 1 from public.profiles
    where id = (select auth.uid()) and role in ('admin', 'super_admin')
  ));

alter policy "Only admins can insert car trims" on public.car_trims
  to authenticated
  with check (exists (
    select 1 from public.profiles
    where id = (select auth.uid()) and role in ('admin', 'super_admin')
  ));

alter policy "Only admins can update car trims" on public.car_trims
  to authenticated
  using (exists (
    select 1 from public.profiles
    where id = (select auth.uid()) and role in ('admin', 'super_admin')
  ))
  with check (exists (
    select 1 from public.profiles
    where id = (select auth.uid()) and role in ('admin', 'super_admin')
  ));

-- Keep the original key for seeds that target (model_id, name).
create unique index car_trims_model_id_lower_name_key
  on public.car_trims (model_id, lower(name));

commit;
