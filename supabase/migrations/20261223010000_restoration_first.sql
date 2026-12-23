-- Labour for emergency response and restoration is our speciality (owner,
-- 23/12/2026), so it leads wherever industries are listed, under the name
-- people know the work by. The other industries' words now match what can be
-- booked: businesses choose whether a job needs a White Card (owner,
-- 16/11/2026), and warehouse work still waits for its rates. Two work types'
-- words are plainer: a restoration technician needs a ticket only when the job
-- asks, and the clean after building work is the builders cleaner's. Words and
-- order an admin has changed stay as they are. A new database gets the same
-- from the seed.

update public.industries set name = 'Emergency response and restoration'
where code = 'restoration' and name = 'Restoration';

update public.industries
set summary = 'Labourers and technicians for water, fire, storm and mould damage.'
where code = 'restoration'
  and summary = 'Restoration labourers and technicians for water, fire, mould and storm damage.';

update public.industries
set description = 'Labour for emergency response and restoration is our speciality. We supply labourers and technicians for water, flood, fire, storm and mould damage to restoration companies, insurance builders and facility managers. You run the job, and they work under your direction.'
where code = 'restoration'
  and description = 'Restoration labourers and technicians for water, fire, mould and storm damage: strip-outs, drying equipment, pack-outs and clean-ups, including urgent call-outs. Ask for IICRC tickets on a job when you need certified technicians.';

update public.industries
set summary = 'Site clean-ups, carrying materials, loading skips and helping the trades.'
where code = 'construction'
  and summary = 'General labourers with a White Card, for building sites, fit-outs and clean-ups.';

update public.industries
set description = 'Labour hire for construction sites, civil works, fit-outs and clean-ups, with general labourers booked by the shift. Ask for a White Card, and only labourers who hold one can take the shift.'
where code = 'construction'
  and description = 'General labourers for building sites, civil works, fit-outs and clean-ups: carrying materials, loading skips and helping the trades. Every worker holds a White Card.';

update public.industries
set summary = 'Offices, venues and sites, and new or renovated spaces ready to hand over.'
where code = 'cleaning'
  and summary = 'Commercial and builders cleaners.';

update public.industries
set summary = 'Lifting, carrying and loading furniture and boxes alongside a removalist.'
where code = 'warehousing_logistics'
  and summary = 'Pick-packers, storepersons, forklift drivers and removalist offsiders.';

update public.industries
set description = 'Removalist offsiders for home and office moves, working with your removalist.'
where code = 'warehousing_logistics'
  and description = 'Pick-packers, storepersons, forklift drivers and removalist offsiders for warehouses, distribution centres and peak seasons. Forklift shifts go only to licensed drivers.';

update public.categories
set description = 'Drying, moisture readings, and fire and mould clean-ups. IICRC tickets are needed only on jobs that ask for them.'
where code = 'restoration_technician'
  and description = 'Skilled water, fire, mould and storm damage work: drying, moisture readings, and mould and fire clean-ups. Jobs can ask for IICRC tickets.';

update public.categories
set description = 'Cleaning offices, venues and other commercial sites, including cleans after restoration work.'
where code = 'commercial_cleaner'
  and description = 'Cleaning offices, builds and commercial sites, including post-construction and post-restoration cleans.';

update public.industries as industry
set sort_order = moved.new_order
from (
  values ('restoration', 30, 10), ('construction', 10, 20), ('cleaning', 20, 30)
) as moved (code, old_order, new_order)
where industry.code = moved.code
  and industry.sort_order = moved.old_order;
