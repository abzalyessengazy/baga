-- Clicks to the Telegram channel t.me/bagaappcom (the owner, 9 Dec 2026), through /go/tg?from=…: the home card
-- ("home"), the invite by Telegram ("invite_tg") or email ("invite_email"). Before this migration the insert just fails quietly.
alter table events drop constraint events_name_check;
alter table events add constraint events_name_check
  check (name in ('visit', 'paste', 'product_view', 'track', 'channel', 'channel_tap', 'share', 'tour', 'tg_channel'));
