create table public.dealer_import_runs (
  id uuid primary key default gen_random_uuid(),
  dealer_id uuid not null references public.dealers(id) on delete cascade,
  initiated_by uuid not null references public.profiles(id) on delete cascade,
  source text not null check (source in ('website', 'csv')),
  source_label text not null,
  state text not null check (state in ('reading', 'ready', 'partial')),
  candidates jsonb not null default '[]' check (jsonb_typeof(candidates) = 'array'),
  rows jsonb not null default '[]' check (jsonb_typeof(rows) = 'array'),
  revision integer not null default 0,
  started_at timestamptz not null default now(),
  finished_at timestamptz
);

create index dealer_import_runs_history_idx
  on public.dealer_import_runs (dealer_id, started_at desc);

alter table public.dealer_import_runs enable row level security;
revoke all on public.dealer_import_runs from anon, authenticated;
grant select on public.dealer_import_runs to authenticated;
grant select, insert, update on public.dealer_import_runs to service_role;

create policy dealer_import_runs_owner_read on public.dealer_import_runs
  for select to authenticated using (
    exists (select 1 from public.dealers d where d.id = dealer_id and d.profile_id = (select auth.uid()))
  );

create table public.dealer_import_listing_links (
  dealer_id uuid not null references public.dealers(id) on delete cascade,
  source text not null,
  stock_key text not null,
  listing_id uuid not null references public.listings(id) on delete cascade,
  primary key (dealer_id, source, stock_key)
);

create index dealer_import_listing_links_listing_idx on public.dealer_import_listing_links (listing_id);
alter table public.dealer_import_listing_links enable row level security;
revoke all on public.dealer_import_listing_links from anon, authenticated;
grant select, insert on public.dealer_import_listing_links to service_role;

create function public.save_dealer_import_listing(
  p_run uuid, p_dealer uuid, p_actor uuid, p_row_key text, p_values jsonb, p_existing uuid
) returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  selected_run public.dealer_import_runs;
  row_data jsonb;
  row_index integer;
  identity_source text;
  identity_key text;
  target_listing uuid;
begin
  select * into strict selected_run from public.dealer_import_runs
    where id = p_run and dealer_id = p_dealer and state in ('ready', 'partial') for update;
  if not exists (
    select 1 from public.dealers d join public.profiles p on p.id = d.profile_id
      where d.id = p_dealer and p.id = p_actor and p.deactivated_at is null
  ) then
    raise exception 'Dealer access is required.';
  end if;

  select value, (ordinality - 1)::integer into strict row_data, row_index
    from jsonb_array_elements(selected_run.rows) with ordinality
    where value->>'key' = p_row_key;
  if row_data->>'outcome' in ('set_aside', 'duplicate') then
    raise exception 'This import row is set aside.';
  end if;
  identity_source := case when selected_run.source = 'website' then selected_run.source_label else 'csv' end;
  identity_key := lower(btrim(row_data->>'stockId'));
  if identity_key is null or identity_key = '' then
    raise exception 'A stock ID is required.';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    concat_ws('/', p_dealer::text, identity_source, identity_key), 0
  ));
  select listing_id into target_listing from public.dealer_import_listing_links
    where dealer_id = p_dealer and source = identity_source and stock_key = identity_key;

  if target_listing is null then
    if p_existing is not null then
      select id into strict target_listing from public.listings
        where id = p_existing and dealer_id = p_dealer and seller_id = p_actor;
    else
      perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(concat_ws('/', p_dealer::text,
        lower(p_values->>'make'), lower(p_values->>'model'), p_values->>'year'), 1));
      if exists (
        select 1 from public.listings l
        where l.dealer_id = p_dealer and l.status not in ('sold', 'removed')
          and lower(l.make) = lower(p_values->>'make') and lower(l.model) = lower(p_values->>'model')
          and l.year = (p_values->>'year')::integer
          and abs(l.price - (p_values->>'price')::numeric) <= (p_values->>'price')::numeric * 0.01
      ) then
        raise exception 'Review the matching Autolist listing before importing.';
      end if;
      insert into public.listings (
        dealer_id, seller_id, status, currency, make, model, year, price, mileage,
        condition, fuel_type, transmission, description, features
      ) values (
        p_dealer, p_actor, 'draft', 'KES', p_values->>'make', p_values->>'model',
        (p_values->>'year')::integer, (p_values->>'price')::numeric,
        (p_values->>'mileage')::integer, p_values->>'condition', p_values->>'fuel',
        p_values->>'transmission', p_values->>'description', p_values->'features'
      ) returning id into target_listing;
    end if;

    insert into public.dealer_import_listing_links (dealer_id, source, stock_key, listing_id)
      values (p_dealer, identity_source, identity_key, target_listing);
  end if;

  update public.dealer_import_runs
    set rows = jsonb_set(rows, array[row_index::text], row_data || p_values ||
          jsonb_build_object('outcome', case when p_existing is null then 'draft' else 'linked' end, 'listingId', target_listing)),
        revision = revision + 1
    where id = p_run;

  return target_listing;
end;
$$;

revoke all on function public.save_dealer_import_listing(uuid, uuid, uuid, text, jsonb, uuid)
  from public, anon, authenticated;
grant execute on function public.save_dealer_import_listing(uuid, uuid, uuid, text, jsonb, uuid) to service_role;
