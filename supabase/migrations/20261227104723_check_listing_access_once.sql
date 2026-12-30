-- Work out who may see a listing once per query instead of once per row.
--
-- The read policies on listings, listing_images, dealers and featured_listing_pins
-- called permission, sales rep and QA account checks for every row. Their
-- answers depend only on who is asking, yet counting public cars took over 100 ms
-- and searches hit the statement timeout under load. Each now runs once per query.
--
-- Policy names, roles and conditions are unchanged, so everyone sees the same rows.
-- Only read (SELECT) policies are touched. Safe to run again.

begin;
set local lock_timeout = '5s';

-- QA accounts whose rows the current viewer must not see (none for a QA viewer).
create or replace function private.hidden_qa_account_ids()
returns uuid[]
language sql stable security definer set search_path = ''
as $$
  select case
    when exists (
      select from auth.users viewer
      where viewer.id = (select auth.uid())
        and viewer.raw_app_meta_data @> '{"qa_account":true}'::jsonb
    ) then '{}'::uuid[]
    else array(
      select u.id from auth.users u
      where u.raw_app_meta_data @> '{"qa_account":true}'::jsonb
    )
  end;
$$;
revoke all on function private.hidden_qa_account_ids() from public;
grant execute on function private.hidden_qa_account_ids() to anon, authenticated;

-- Listings the current viewer manages as a sales rep.
-- Same conditions as public.sales_agent_can_manage_listing(); keep the two in step.
create or replace function private.managed_listing_ids()
returns setof uuid
language sql stable security definer set search_path = ''
as $$
  select l.id
  from public.dealer_sales_agents dsa
  join public.dealers d on d.id = dsa.dealer_id
  join public.listings l on l.seller_id = d.profile_id
  where dsa.agent_profile_id = (select auth.uid())
    and dsa.status = 'active'
    and dsa.invite_status = 'accepted'
    and 'listings.manage' = any (dsa.permissions)
    and (dsa.listings_scope = 'all' or l.assigned_agent_id = dsa.id);
$$;
revoke all on function private.managed_listing_ids() from public;
grant execute on function private.managed_listing_ids() to anon, authenticated;

-- listings
alter policy "Admins view all listings." on public.listings
  using (
    (select public.has_permission((select auth.uid()), 'admin.manage_listings'))
    or (select public.has_permission((select auth.uid()), 'admin.review_listings'))
  );
alter policy "Sales reps view dealer listings." on public.listings
  using (id in (select private.managed_listing_ids()));

-- listing_images
alter policy "Admins view all listing images." on public.listing_images
  using (
    (select public.has_permission((select auth.uid()), 'admin.manage_listings'))
    or (select public.has_permission((select auth.uid()), 'admin.review_listings'))
  );
alter policy "Sales reps view dealer listing images." on public.listing_images
  using (listing_id in (select private.managed_listing_ids()));

-- featured_listing_pins
alter policy "Admins view featured listing pins." on public.featured_listing_pins
  using (
    (select public.has_permission((select auth.uid()), 'admin.manage_cms'))
    or (select public.has_permission((select auth.uid()), 'admin.manage_listings'))
  );

-- dealers
alter policy "Admins view all dealer profiles." on public.dealers
  using ((select public.has_permission((select auth.uid()), 'admin.manage_dealers')));
alter policy "QA dealerships require a QA account" on public.dealers
  using (profile_id <> all ((select private.hidden_qa_account_ids())::uuid[]));

-- This rule is not in every environment, so change it only where it exists.
do $$
begin
  if exists (
    select from pg_policies
    where schemaname = 'public' and tablename = 'listings'
      and policyname = 'QA listings require a QA account'
  ) then
    alter policy "QA listings require a QA account" on public.listings
      using (seller_id <> all ((select private.hidden_qa_account_ids())::uuid[]));
  end if;
end;
$$;

-- Dealer card shown on each listing: same columns and conditions, one QA check.
create or replace function private.public_dealer_cards()
returns table (
  id uuid, status text, name text, logo_url text, city text, county text,
  mobile text, whatsapp text, email text, address text, about_text text, social_links jsonb
)
language sql stable security definer set search_path = ''
as $$
  select d.id, d.status, d.name, d.logo_url, d.city, d.county,
    d.mobile, d.whatsapp, d.email, d.address, d.about_text, d.social_links
  from public.dealers d
  join public.profiles p on p.id=d.profile_id and p.deactivated_at is null
  where d.profile_id <> all ((select private.hidden_qa_account_ids())::uuid[])
    and (d.status='APPROVED' or exists (
      select from public.listings l where l.dealer_id=d.id and l.seller_id=d.profile_id
        and l.status='active' and l.sale_channel in ('standard', 'dealer_public')
    ));
$$;

commit;
