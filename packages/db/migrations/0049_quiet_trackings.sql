-- Trackings nobody comes back to (the owner, 3 Dec 2026; DECISIONS.md 2026-12-03 "Quiet trackings";
-- packages/core/src/waiting.ts). «Всё ещё ждёте?» is asked once after 30 quiet days; its answer is kept here.
alter table trackings add column waiting_asked_at timestamptz;
alter table trackings add column kept_at timestamptz;
alter table trackings add column waiting_answer text check (waiting_answer in ('keep', 'low', 'stop'));
alter table notifications drop constraint notifications_type_check;
alter table notifications add constraint notifications_type_check
  check (type in ('target_reached', 'first_price', 'bought_ask', 'store_target', 'still_waiting'));
