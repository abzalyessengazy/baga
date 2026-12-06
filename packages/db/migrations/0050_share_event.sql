-- «Поделиться» (the owner, 6 Dec 2026; apps/web/src/components/ShareButton.tsx): each share is a funnel step; its
-- detail is the way it went (native, whatsapp, telegram, copy). Before this migration the site's insert just fails quietly.
alter table events drop constraint events_name_check;
alter table events add constraint events_name_check
  check (name in ('visit', 'paste', 'product_view', 'track', 'channel', 'channel_tap', 'share'));
