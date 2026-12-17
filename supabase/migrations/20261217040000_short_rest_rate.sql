-- Paying for a short rest (owner, 16/12/2026). When approved hours leave a
-- worker less than the rest_between_shifts_hours setting (10) after their
-- last shift, the whole later shift is paid at least the rate card's short
-- rest rate, a multiplier of its base rate like the others. Pay only:
-- Shifta covers it, and the business is charged as usual (src/domain/pay.ts
-- costShift). Blank where the award pays none.
--
-- The launch cards: double time, for a casual 2.25, on the cleaning and
-- building cards; none for removalist offsiders, as the road transport
-- award's rest after overtime doesn't cover casuals. Bookings made on them
-- before get it too, as it can only pay more. A new database gets the same
-- from the seed.
--
-- The worker's pay (my_timesheet_pay()) shows the extra as its own line.
-- The site before this one ignores the column, and only this one's costing
-- pays the extra.

alter table public.rate_cards
  add column short_rest_multiplier numeric(5,3)
    check (short_rest_multiplier > 0);

comment on column public.rate_cards.short_rest_multiplier is
  'The rate for a whole shift started before the worker had the rest between shifts after their last one, as a multiplier of the base rate (src/domain/rates.ts shortRestMultiplier). Null: the award pays none.';

-- The launch cards, for databases whose cards came from the seed before.
update public.rate_cards rc
set short_rest_multiplier = 2.25,
    notes = rc.notes || ' Started without the rest between shifts: the whole shift at 2.25 (owner, 16/12/2026).'
from public.categories c
where c.id = rc.category_id
  and c.code in (
    'commercial_cleaner', 'builders_cleaner', 'restoration_labourer',
    'contents_packout', 'strip_out_demolition', 'mould_remediation_assistant',
    'general_labourer'
  )
  and rc.business_id is null
  and rc.effective_from = date '2026-11-01'
  and rc.short_rest_multiplier is null;

update public.rate_cards rc
set short_rest_multiplier = 2.25
from public.categories c
where c.id = rc.category_id
  and c.code = 'restoration_technician'
  and rc.business_id is null
  and rc.effective_from = date '2026-11-01'
  and rc.short_rest_multiplier is null;

update public.rate_cards rc
set notes = rc.notes || ' No short rest rate: the award''s rest after overtime doesn''t cover casuals (owner, 16/12/2026).'
from public.categories c
where c.id = rc.category_id
  and c.code = 'removalist_offsider'
  and rc.business_id is null
  and rc.effective_from = date '2026-11-01'
  and rc.notes not like '%No short rest rate%';

-- Booked and priced terms keep a copy of the card.
update public.assignment_rates ar
set cost_rules = jsonb_set(ar.cost_rules, '{card,shortRestMultiplier}', to_jsonb(rc.short_rest_multiplier))
from public.rate_cards rc
where rc.id = ar.rate_card_id
  and rc.short_rest_multiplier is not null
  and ar.cost_rules ? 'card'
  and not ar.cost_rules -> 'card' ? 'shortRestMultiplier';

update public.shift_pay sp
set cost_rules = jsonb_set(sp.cost_rules, '{card,shortRestMultiplier}', to_jsonb(rc.short_rest_multiplier))
from public.rate_cards rc
where rc.id = sp.rate_card_id
  and rc.short_rest_multiplier is not null
  and sp.cost_rules ? 'card'
  and not sp.cost_rules -> 'card' ? 'shortRestMultiplier';

-- The worker's pay: the hours at each rate, then the extra for a short
-- rest, the call-out loading and each allowance.
create or replace function public.my_timesheet_pay(p_id uuid)
returns table (
  rate_type text,
  kind text,
  minutes integer,
  rate_cents integer,
  pay_cents integer
)
language sql
stable
security definer
set search_path = ''
as $$
  with costed as (
    select k.cost
    from public.timesheets t
    join public.timesheet_costs k on k.timesheet_id = t.id
    where t.id = p_id
      and t.worker_id = public.my_worker_id()
      and t.status in ('approved', 'auto_approved', 'adjusted')
      and (k.start_at, k.finish_at, k.break_minutes)
        = (t.start_at, t.finish_at, t.break_minutes)
  ),
  lines as (
    select
      l.line ->> 'type' as rate_type,
      l.line ->> 'kind' as kind,
      (l.line ->> 'minutes')::integer as minutes,
      (l.line ->> 'payRateCents')::integer as rate_cents,
      (l.line ->> 'payCents')::integer as pay_cents,
      l.n as position
    from costed c
    cross join lateral jsonb_array_elements(
      coalesce(c.cost -> 'lines', '[]'::jsonb)
    ) with ordinality as l (line, n)
    union all
    -- After a short rest, the extra that brings those hours up to its rate.
    select 'short_rest', 'short_rest',
      (c.cost #>> '{shortRest,minutes}')::integer,
      (c.cost #>> '{shortRest,payRateCents}')::integer,
      (c.cost #>> '{shortRest,payCents}')::integer,
      500000
    from costed c
    where c.cost ? 'shortRest'
    union all
    -- The call-out loading is paid on top of the hours.
    select 'callout', 'loading', null, null, (c.cost ->> 'urgentPayCents')::integer, 1000000
    from costed c
    where coalesce((c.cost ->> 'urgentPayCents')::integer, 0) > 0
    union all
    -- Then each allowance, by name.
    select a.item ->> 'name', 'allowance', null, null, (a.item ->> 'payCents')::integer,
      2000000 + a.n
    from costed c
    cross join lateral jsonb_array_elements(
      coalesce(c.cost -> 'allowances', '[]'::jsonb)
    ) with ordinality as a (item, n)
  )
  select rate_type, kind, minutes, rate_cents, pay_cents
  from lines
  order by position;
$$;
