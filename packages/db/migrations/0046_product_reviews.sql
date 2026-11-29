-- Kaspi's review count and rating per product per day, saved whenever the collector reads the product page (weekly for
-- tracked products, monthly for the rest; no extra request). The growth of reviews is the best public sign of sales
-- speed (audit 29 Nov 2026), for later seller reports. One row per product and Almaty day.
create table product_reviews (
  product_id bigint not null references products(id) on delete cascade,
  day date not null,
  reviews integer not null check (reviews >= 0),
  rating numeric(2, 1),
  primary key (product_id, day)
);
-- The website never reads it (no grant to baga_web); only the collector writes it.
alter table product_reviews enable row level security;
