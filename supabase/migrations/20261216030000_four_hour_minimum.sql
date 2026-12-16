-- Every work type pays at least 4 hours a shift (owner, 16/12/2026). The road
-- transport award pays casuals at least 4 hours each time they start, the
-- cleaning award up to 4 depending on the size of the site, and the building
-- and storage awards 4, so commercial cleaners and removalist offsiders go up
-- from 3. Shifts priced before keep the minimum they were priced with. A new
-- database gets the same from the seed.

alter table public.categories alter column min_engagement_hours set default 4;

update public.categories
set min_engagement_hours = 4
where archived_at is null
  and min_engagement_hours < 4;
