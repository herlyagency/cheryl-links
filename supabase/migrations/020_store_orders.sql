-- Print shop: settings, stock, orders, processed Stripe events and donations.
-- The shop starts closed. Unknown shipping and tax details stay null, and any null keeps it closed.
-- Browsers never write orders: only the functions below do, after checking the rules here.

-- The published page only carries this switch. Products and prices are read live from get_store().
alter table public.site_drafts add constraint draft_store_open_boolean
  check (jsonb_typeof(config #> '{profile,storeOpen}') = 'boolean');
alter table public.site_published add constraint published_store_open_boolean
  check (jsonb_typeof(config #> '{profile,storeOpen}') = 'boolean');

alter table public.store_products
  add column price_cents int check (price_cents between 100 and 1000000),
  -- Copies left to sell. Copies held by an open checkout are already subtracted.
  add column stock int not null default 0 check (stock between 0 and 10000),
  add column listed boolean not null default false,
  add column description text not null default '' check (char_length(description) <= 300),
  add column image_url text check (public.valid_destination(image_url, true));
update public.store_products set price_cents = 20000 where kind = 'poster';
grant insert (price_cents, stock, listed, description, image_url),
  update (price_cents, stock, listed, description, image_url)
  on public.store_products to authenticated;

create table public.store_settings (
  id int primary key default 1 check (id = 1),
  -- test = Stripe sandbox, visible to the signed-in owner only. live = real orders.
  mode text not null default 'off' check (mode in ('off', 'test', 'live')),
  ship_countries text[] not null default '{}' check (
    array_position(ship_countries, null) is null and cardinality(ship_countries) <= 100
    and array_to_string(ship_countries, ',') ~ '^([A-Z]{2}(,[A-Z]{2})*)?$'
  ),
  shipping_cents int check (shipping_cents between 0 and 100000),
  tax_behavior text check (tax_behavior in ('exclusive', 'inclusive')),
  tax_code text check (tax_code ~ '^txcd_[0-9]{8}$'),
  -- Stripe silently collects $0 without a registration, so the owner confirms them for each
  -- mode. Confirming the sandbox never counts for live orders.
  tax_confirmed_mode text check (tax_confirmed_mode in ('test', 'live')),
  charity_bps int not null default 1000 check (charity_bps between 0 and 10000),
  charity_name text check (char_length(btrim(charity_name)) between 1 and 120),
  charity_public boolean not null default false,
  support_email text check (support_email ~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' and char_length(support_email) <= 200),
  returns_policy text check (char_length(btrim(returns_policy)) between 1 and 1000),
  updated_at timestamptz not null default now(),
  check (not charity_public or charity_name is not null)
);
insert into public.store_settings default values;

create table public.store_orders (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  -- The buyer's return page finds an order by this unguessable value and nothing else.
  token uuid not null unique default gen_random_uuid(),
  -- One purchase attempt. Repeating it returns the same order instead of a second one.
  request_key uuid not null unique,
  livemode boolean not null,
  product_id uuid references public.store_products (id) on delete set null,
  -- What was sold, copied so later edits never rewrite an order.
  kind text not null,
  title text not null,
  unit_cents int not null check (unit_cents > 0),
  shipping_cents int not null check (shipping_cents >= 0),
  currency text not null default 'usd',
  charity_cents int not null check (charity_cents >= 0),
  -- Everything else sent to Stripe, so a retry repeats exactly the same request.
  terms jsonb not null,
  expires_at timestamptz not null,
  status text not null default 'pending'
    check (status in ('pending', 'processing', 'paid', 'failed', 'expired', 'refunded')),
  stock_held boolean not null default true,
  -- Anything the owner must look at before shipping.
  review text[] not null default '{}',
  stripe_session_id text unique,
  session_url text,
  stripe_payment_intent text unique,
  email text,
  ship_name text,
  ship_address jsonb,
  tax_cents int,
  total_cents int,
  paid_at timestamptz,
  refunded_cents int not null default 0 check (refunded_cents >= 0),
  disputed boolean not null default false,
  charge_read_at timestamptz,
  shipped_at timestamptz,
  tracking text check (char_length(tracking) <= 200)
);
create index store_orders_created_idx on public.store_orders (created_at desc);

create table public.store_events (
  id text primary key,
  type text not null,
  order_id uuid not null references public.store_orders (id),
  processed_at timestamptz not null default now()
);

-- Donations the owner has actually made. Nothing here moves money.
create table public.store_donations (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  donated_on date not null,
  amount_cents int not null check (amount_cents between 1 and 100000000),
  recipient text not null check (char_length(btrim(recipient)) between 1 and 120)
);

alter table public.store_settings enable row level security;
alter table public.store_orders enable row level security;
alter table public.store_events enable row level security;
alter table public.store_donations enable row level security;
-- Edge Functions only go through the functions below, so even their role gets no direct access.
revoke all on public.store_settings, public.store_orders, public.store_events, public.store_donations
  from public, anon, authenticated, service_role;
revoke all on public.store_products from service_role;
grant select, update (mode, ship_countries, shipping_cents, tax_behavior, tax_code, tax_confirmed_mode,
  charity_bps, charity_name, charity_public, support_email, returns_policy, updated_at)
  on public.store_settings to authenticated;
grant select on public.store_orders to authenticated;
grant select, delete, insert (donated_on, amount_cents, recipient) on public.store_donations to authenticated;
create policy owner_read_settings on public.store_settings for select to authenticated using (public.is_owner());
create policy owner_edit_settings on public.store_settings for update to authenticated
  using (public.is_owner()) with check (public.is_owner());
create policy owner_read_orders on public.store_orders for select to authenticated using (public.is_owner());
create policy owner_manage_donations on public.store_donations for all to authenticated
  using (public.is_owner()) with check (public.is_owner());

-- What still keeps the shop closed. src/store-model.js shows the same list in the admin.
create function public.store_blockers(s public.store_settings) returns text[]
language sql immutable set search_path = '' as $$
  select array_remove(array[
    case when s.mode = 'off' then 'off' end,
    case when cardinality(s.ship_countries) = 0 then 'ship_countries' end,
    case when s.shipping_cents is null then 'shipping_cents' end,
    case when s.tax_behavior is null then 'tax_behavior' end,
    case when s.tax_code is null then 'tax_code' end,
    case when s.mode <> 'off' and s.tax_confirmed_mode is distinct from s.mode then 'tax_confirmed' end,
    case when s.mode = 'live' and s.support_email is null then 'support_email' end,
    case when s.mode = 'live' and s.returns_policy is null then 'returns_policy' end
  ], null);
$$;

-- The mode checkout may use right now: 'off' unless every setting is in place.
create function public.store_mode() returns text
language sql stable security definer set search_path = '' as $$
  select case when cardinality(public.store_blockers(s)) = 0 then s.mode else 'off' end
  from public.store_settings s where id = 1;
$$;

-- Public catalog. Null while closed, and while testing for everyone but the owner.
-- Live products without a photo are announced as coming soon and can't be bought.
create function public.get_store() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare s public.store_settings; open_mode text := public.store_mode();
begin
  if open_mode = 'off' or (open_mode = 'test' and not public.is_owner()) then return null; end if;
  select * into s from public.store_settings where id = 1;
  return jsonb_build_object(
    'mode', s.mode, 'currency', 'usd', 'shipping_cents', s.shipping_cents,
    'tax_behavior', s.tax_behavior, 'ship_countries', to_jsonb(s.ship_countries),
    'support_email', s.support_email, 'returns_policy', s.returns_policy,
    'charity', case when s.charity_public then jsonb_build_object('name', s.charity_name, 'bps', s.charity_bps) end,
    'products', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', p.id, 'kind', p.kind, 'title', p.title, 'description', p.description,
        'price_cents', p.price_cents, 'image_url', p.image_url,
        'status', case
          when s.mode = 'live' and p.image_url is null then 'coming_soon'
          when p.stock > 0 then 'available' else 'sold_out' end
      ) order by p.title, p.id), '[]'::jsonb)
      from public.store_products p where p.listed and p.price_cents is not null
    )
  );
end $$;

-- Gives a held copy back exactly once, whoever calls it and however often.
create function public.return_store_stock(p_order uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare product uuid;
begin
  update public.store_orders set stock_held = false where id = p_order and stock_held returning product_id into product;
  if found then update public.store_products set stock = stock + 1 where id = product; end if;
end $$;

-- Starts a purchase: checks the shop is open in this mode, takes one copy and fixes the price.
-- The browser only names a product. It never sends a price, shipping cost or tax.
create function public.reserve_store_order(p_request_key uuid, p_product uuid, p_livemode boolean, p_origin text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare s public.store_settings; p public.store_products; o public.store_orders; stale uuid;
begin
  -- Two copies of the same request wait for each other instead of taking two posters.
  perform pg_advisory_xact_lock(hashtextextended(p_request_key::text, 0));
  select * into o from public.store_orders where request_key = p_request_key;
  if found then
    if o.product_id is distinct from p_product or o.livemode <> p_livemode or o.terms->>'origin' <> p_origin then
      return jsonb_build_object('error', 'conflict');
    end if;
    return to_jsonb(o);
  end if;

  select * into s from public.store_settings where id = 1 for share;
  if public.store_mode() <> (case when p_livemode then 'live' else 'test' end) then
    return jsonb_build_object('error', 'closed');
  end if;

  -- A checkout that never reached Stripe sends no expiry event. Once its time is up, no
  -- session made from it can still be open, so its copy can go back on sale.
  for stale in
    select id from public.store_orders
    where status = 'pending' and stripe_session_id is null and expires_at < now() - interval '10 minutes'
    order by id for update skip locked
  loop
    update public.store_orders set status = 'expired' where id = stale;
    perform public.return_store_stock(stale);
  end loop;

  update public.store_products set stock = stock - 1
  where id = p_product and listed and price_cents is not null and stock > 0
    and (not p_livemode or image_url is not null)
  returning * into p;
  if not found then return jsonb_build_object('error', 'unavailable'); end if;

  insert into public.store_orders
    (request_key, livemode, product_id, kind, title, unit_cents, shipping_cents, charity_cents, expires_at, terms)
  values (
    p_request_key, p_livemode, p.id, p.kind, p.title, p.price_cents, s.shipping_cents,
    round(p.price_cents * s.charity_bps / 10000.0),
    -- Stripe's shortest hold is 30 minutes. The extra five leave room for a retry.
    date_trunc('second', now()) + interval '35 minutes',
    jsonb_build_object('origin', p_origin, 'tax_behavior', s.tax_behavior, 'tax_code', s.tax_code,
      'countries', to_jsonb(s.ship_countries), 'image', p.image_url, 'charity_bps', s.charity_bps)
  ) returning * into o;
  return to_jsonb(o);
end $$;

create function public.save_store_session(p_order uuid, p_session text, p_url text) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  update public.store_orders set stripe_session_id = p_session, session_url = p_url
  where id = p_order and (stripe_session_id is null or stripe_session_id = p_session);
  return found;
end $$;

-- Only for a checkout Stripe definitely refused to create.
create function public.fail_store_order(p_order uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  update public.store_orders set status = 'failed'
  where id = p_order and status = 'pending' and stripe_session_id is null;
  if found then perform public.return_store_stock(p_order); end if;
end $$;

-- Applies one verified Stripe event about a checkout. p_session is the session as Stripe
-- reports it now, not the event's copy, so late and repeated events can't undo newer news.
create function public.apply_store_session(p_event text, p_type text, p_livemode boolean, p_session jsonb)
returns text language plpgsql security definer set search_path = '' as $$
declare
  o public.store_orders;
  flags text[] := '{}';
  tax int := (p_session->>'tax')::int;
begin
  select * into o from public.store_orders where id = (p_session->>'order')::uuid for update;
  if not found then return 'missing'; end if;
  if o.livemode <> p_livemode or coalesce(o.stripe_session_id, p_session->>'id') is distinct from p_session->>'id' then
    return 'mismatch';
  end if;
  insert into public.store_events (id, type, order_id) values (p_event, p_type, o.id) on conflict do nothing;
  if not found then return 'duplicate'; end if;
  update public.store_orders set stripe_session_id = p_session->>'id' where id = o.id;

  if p_session->>'status' = 'complete' and p_session->>'payment_status' = 'paid' then
    if o.status in ('paid', 'refunded') then return 'unchanged'; end if;
    -- The money has arrived, so the order is always recorded. Surprises block shipping instead.
    if (p_session->>'total')::int is distinct from
        o.unit_cents + o.shipping_cents + (case when o.terms->>'tax_behavior' = 'exclusive' then coalesce(tax, 0) else 0 end)
      or p_session->>'currency' is distinct from o.currency then flags := flags || 'amount'::text; end if;
    if p_session->>'tax_status' is distinct from 'complete' then flags := flags || 'tax'::text; end if;
    if not coalesce(o.terms->'countries' ? (p_session#>>'{address,country}'), false) then flags := flags || 'address'::text; end if;
    if not o.stock_held then
      update public.store_products set stock = stock - 1 where id = o.product_id and stock > 0;
      if not found then flags := flags || 'oversold'::text; end if;
    end if;
    update public.store_orders set status = 'paid', stock_held = false, paid_at = now(), review = flags,
      stripe_payment_intent = p_session->>'payment_intent', email = p_session->>'email',
      ship_name = p_session->>'name', ship_address = nullif(p_session->'address', 'null'::jsonb),
      tax_cents = tax, total_cents = (p_session->>'total')::int
    where id = o.id;
    return 'paid';
  end if;

  if p_type = 'checkout.session.async_payment_failed' and o.status in ('pending', 'processing') then
    update public.store_orders set status = 'failed' where id = o.id;
    perform public.return_store_stock(o.id);
    return 'failed';
  end if;
  if p_session->>'status' = 'complete' and o.status = 'pending' then
    -- A bank payment that takes days. Keep the copy held and wait.
    update public.store_orders set status = 'processing', email = p_session->>'email' where id = o.id;
    return 'processing';
  end if;
  if p_session->>'status' = 'expired' and o.status = 'pending' then
    update public.store_orders set status = 'expired' where id = o.id;
    perform public.return_store_stock(o.id);
    return 'expired';
  end if;
  return 'unchanged';
end $$;

-- Applies refunds and disputes. p_read_at is when Stripe was asked: an older answer that
-- arrives late is ignored. Refunded copies aren't restocked; the owner decides that.
create function public.apply_store_charge(p_event text, p_type text, p_livemode boolean, p_charge jsonb, p_read_at timestamptz)
returns text language plpgsql security definer set search_path = '' as $$
declare o public.store_orders; refunded int := (p_charge->>'refunded')::int;
begin
  select * into o from public.store_orders where id = (p_charge->>'order')::uuid for update;
  if not found then return 'missing'; end if;
  if o.livemode <> p_livemode then return 'mismatch'; end if;
  -- The payment itself hasn't been recorded yet. Stripe will send this again.
  if o.status not in ('paid', 'refunded') then return 'not_ready'; end if;
  if o.stripe_payment_intent is distinct from p_charge->>'payment_intent' then return 'mismatch'; end if;
  insert into public.store_events (id, type, order_id) values (p_event, p_type, o.id) on conflict do nothing;
  if not found then return 'duplicate'; end if;
  if o.charge_read_at >= p_read_at then return 'unchanged'; end if;
  update public.store_orders set refunded_cents = refunded, charge_read_at = p_read_at,
    disputed = coalesce((p_charge->>'disputed')::boolean, false),
    status = case when refunded >= total_cents then 'refunded' else 'paid' end
  where id = o.id;
  return 'updated';
end $$;

-- The buyer's return page. The token is the only key, and no personal details come back.
create function public.get_store_order(p_token uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('title', title, 'livemode', livemode, 'shipped', shipped_at is not null, 'status', status)
  from public.store_orders where token = p_token;
$$;

create function public.set_store_shipment(p_order uuid, p_shipped boolean, p_tracking text default null) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_owner() then raise exception 'Owner access required' using errcode = '42501'; end if;
  update public.store_orders set
    shipped_at = case when p_shipped then coalesce(shipped_at, now()) end,
    tracking = case when p_shipped then nullif(btrim(p_tracking), '') end
  where id = p_order and (not p_shipped or (status = 'paid' and review = '{}' and not disputed));
  if not found then raise exception 'This order can''t be shipped yet' using errcode = 'P0001'; end if;
end $$;

create function public.clear_store_review(p_order uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_owner() then raise exception 'Owner access required' using errcode = '42501'; end if;
  update public.store_orders set review = '{}' where id = p_order;
end $$;

-- Charity owed from real orders, less refunds in proportion, and what has been donated so far.
create function public.store_charity() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_owner() then raise exception 'Owner access required' using errcode = '42501'; end if;
  return (
    select jsonb_build_object(
      'accrued', coalesce(sum(store_order_charity) filter (where livemode), 0),
      'test_accrued', coalesce(sum(store_order_charity) filter (where not livemode), 0),
      'donated', (select coalesce(sum(amount_cents), 0) from public.store_donations)
    )
    from (
      select livemode, round(charity_cents * greatest(total_cents - refunded_cents, 0)::numeric / total_cents) as store_order_charity
      from public.store_orders where status in ('paid', 'refunded') and total_cents > 0
    ) x
  );
end $$;

-- Supabase grants new functions to browsers by default, so take that away first.
revoke all on function
  public.store_blockers(public.store_settings), public.store_mode(), public.get_store(),
  public.return_store_stock(uuid), public.reserve_store_order(uuid, uuid, boolean, text),
  public.save_store_session(uuid, text, text), public.fail_store_order(uuid),
  public.apply_store_session(text, text, boolean, jsonb),
  public.apply_store_charge(text, text, boolean, jsonb, timestamptz),
  public.get_store_order(uuid), public.set_store_shipment(uuid, boolean, text),
  public.clear_store_review(uuid), public.store_charity()
  from public, anon, authenticated, service_role;
grant execute on function public.get_store(), public.get_store_order(uuid) to anon, authenticated;
grant execute on function public.set_store_shipment(uuid, boolean, text), public.clear_store_review(uuid),
  public.store_charity() to authenticated;
grant execute on function public.store_mode(), public.reserve_store_order(uuid, uuid, boolean, text),
  public.save_store_session(uuid, text, text), public.fail_store_order(uuid),
  public.apply_store_session(text, text, boolean, jsonb),
  public.apply_store_charge(text, text, boolean, jsonb, timestamptz) to service_role;
