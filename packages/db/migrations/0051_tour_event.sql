-- The product page tour (the owner, 8 Dec 2026; apps/web/src/components/Tour.tsx): each start ("start", or "replay"
-- from the footer), finish ("done") and skip ("skip_<step>") is a funnel step. Before this migration the site's insert
-- just fails quietly.
alter table events drop constraint events_name_check;
alter table events add constraint events_name_check
  check (name in ('visit', 'paste', 'product_view', 'track', 'channel', 'channel_tap', 'share', 'tour'));
