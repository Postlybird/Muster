-- The home page now shows an industry's summary under its example job (owner,
-- 24/12/2026), where cleaning's listed places without saying what the workers
-- do there. Words an admin has changed stay as they are. A new database gets
-- the same from the seed.
update public.industries
set summary = 'Cleaning offices, venues and sites, and getting new or renovated spaces ready to hand over.'
where code = 'cleaning'
  and summary = 'Offices, venues and sites, and new or renovated spaces ready to hand over.';
