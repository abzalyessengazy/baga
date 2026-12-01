-- «Ещё N раз ваша цена нашлась в Halyk Market, Technodom, Sulpak» under «Поймали снижение» (the owner, 2 Dec 2026).
-- store_caught_live: every sent «ваша цена есть на …» message (store_target) to a real person, one row per tracking and
-- store match: the store's price it reported (the lowest, if sent more than once) and Kaspi's lowest observed price at the
-- first send. Observed prices only; Kaspi was above the target and the store at or below it when it was queued.
create view store_caught_live with (security_invoker = true) as
with s as (
  select n.tracking_id, n.match_id, min(n.price) as store_price, min(n.sent_at) as sent_at
  from notifications n
  where n.type = 'store_target' and n.status = 'sent' and n.match_id is not null and n.sent_at is not null
  group by n.tracking_id, n.match_id)
select s.tracking_id, s.match_id, t.product_id, k.code as store, s.store_price, kp.kaspi_price, s.sent_at
from s join trackings t on t.id = s.tracking_id
join store_matches m on m.id = s.match_id join marketplaces k on k.id = m.marketplace_id
cross join lateral (select o.min_price as kaspi_price from price_observations o where o.product_id = t.product_id
  and o.observed_at <= s.sent_at and o.min_price is not null order by o.observed_at desc limit 1) kp
where t.watcher_id is not null
  and not exists (select 1 from watchers w where w.id = t.watcher_id and w.internal)
  and kp.kaspi_price > s.store_price;

-- The ledger, as caught_drops (0042): a store find once told stays counted after the person deletes their data or the
-- tracking ends. No foreign keys on purpose. Written by the worker after its sends (recordStoreCaught).
create table store_caught (
  tracking_id uuid not null,
  match_id bigint not null,
  product_id bigint not null,
  store text not null,
  store_price integer not null check (store_price > 0),
  kaspi_price integer not null check (kaspi_price > 0),
  sent_at timestamptz not null,
  recorded_at timestamptz not null default now(),
  primary key (tracking_id, match_id)
);
alter table store_caught enable row level security;
insert into store_caught (tracking_id, match_id, product_id, store, store_price, kaspi_price, sent_at)
  select tracking_id, match_id, product_id, store, store_price, kaspi_price, sent_at from store_caught_live;

do $$ begin
  if exists (select 1 from pg_roles where rolname = 'baga_reporter') then
    grant select on store_caught, store_caught_live to baga_reporter;
    create policy reporter_read on store_caught for select to baga_reporter using (true);
  end if;
  if exists (select 1 from pg_roles where rolname = 'baga_web') then
    -- Read only for the site, as caught_drops (0044): the worker writes the ledger.
    grant select on store_caught, store_caught_live to baga_web;
    revoke insert, update, delete, truncate on store_caught from baga_web;
  end if;
end $$;
