-- Link scanners are not people (the owner, 30 Nov 2026): right after the BAĞA TikTok post, three bursts of five fresh
-- browsers came from tiktok.com within seconds, each a single visit and nothing else, and the home page counted them as
-- «Людей с BAĞA». The worker moves such visits here (moveBotVisits, packages/db/src/funnel.ts), so every count that
-- reads `events` leaves them out and nothing is lost. Same columns as `events`, plus when they were moved.
create table bot_visits (like events including defaults, moved_at timestamptz not null default now());
alter table bot_visits enable row level security;
