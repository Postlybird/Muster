-- Two allowance decisions (owner, 16/12/2026), from the award questions:
--
-- * The cleaning award's meal allowance, for more than 2 hours of overtime
--   without notice the day before, is paid on any shift with more than
--   2 hours of overtime, whatever rate it's paid at, as we can't tell what
--   notice was given. Allowances are no longer paid for overtime past the
--   booked finish (late_overtime), so every one that was is now paid on the
--   shift's overtime (src/domain/pay.ts shiftAllowances): on the rate cards,
--   and on the bookings and shifts priced with them, which can only pay more.
-- * Removalist offsiders get the road transport award's furniture carter
--   allowance: a 38th of $27.39 a week, rounded up to $0.73, for each hour
--   paid. Shifts priced before keep the allowances they were priced with.
--
-- The site before this one leaves out allowances paid these new ways until
-- it's replaced; the pay run costs the week's hours again before paying
-- them. A new database gets the same from the seed.

comment on column public.rate_cards.allowances is
  'The award''s allowances (src/domain/rates.ts allowancesFrom): name, pay_cents (each time, or each hour), when (each_shift, each_day, overtime or each_hour) and after_hours (hours of overtime).';

-- Allowances paid on late overtime, now paid on the shift's overtime.
create function pg_temp.paid_on_overtime(allowances jsonb)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select coalesce(
    jsonb_agg(
      case
        when a ->> 'when' = 'late_overtime'
          then jsonb_set(a, '{when}', '"overtime"')
        else a
      end
      order by t.ord
    ),
    '[]'::jsonb
  )
  from jsonb_array_elements(allowances) with ordinality as t (a, ord)
$$;

update public.rate_cards
set allowances = pg_temp.paid_on_overtime(allowances)
where allowances @> '[{"when": "late_overtime"}]';

-- Booked terms keep the priced allowances and a copy of the card's.
update public.assignment_rates
set cost_rules = jsonb_set(
      jsonb_set(
        cost_rules,
        '{allowances}',
        pg_temp.paid_on_overtime(cost_rules -> 'allowances')
      ),
      '{card,allowances}',
      pg_temp.paid_on_overtime(cost_rules -> 'card' -> 'allowances')
    )
where cost_rules -> 'allowances' @> '[{"when": "late_overtime"}]'
   or cost_rules -> 'card' -> 'allowances' @> '[{"when": "late_overtime"}]';

update public.shift_pay
set cost_rules = jsonb_set(
      jsonb_set(
        cost_rules,
        '{allowances}',
        pg_temp.paid_on_overtime(cost_rules -> 'allowances')
      ),
      '{card,allowances}',
      pg_temp.paid_on_overtime(cost_rules -> 'card' -> 'allowances')
    )
where cost_rules -> 'allowances' @> '[{"when": "late_overtime"}]'
   or cost_rules -> 'card' -> 'allowances' @> '[{"when": "late_overtime"}]';

drop function pg_temp.paid_on_overtime(jsonb);

-- The launch cards' notes, for databases whose cards came from the seed
-- before: the meal allowance, the furniture carter allowance, and the
-- overtime rules the owner settled (no longer "to confirm").
update public.rate_cards rc
set notes = replace(
      replace(
        rc.notes,
        'To confirm with the accountant: overtime after 7.6 hours a day for casuals.',
        'Meal allowance, $17.53: when a shift has more than 2 hours of overtime.'
      ),
      'Rules as for the level 1 cleaning card. Meal allowance, $17.53: when a shift has more than 2 hours of overtime.',
      'Rules and meal allowance as for the level 1 cleaning card.'
    )
from public.categories c
where c.id = rc.category_id
  and c.code in (
    'commercial_cleaner', 'builders_cleaner', 'restoration_technician', 'restoration_labourer',
    'contents_packout', 'strip_out_demolition', 'mould_remediation_assistant'
  )
  and rc.business_id is null
  and rc.effective_from = date '2026-11-01';

update public.rate_cards rc
set notes = replace(
      rc.notes,
      ' To confirm with the accountant: ordinary hours 7 am to 6 pm, and overtime after 8 hours a day for casuals.',
      ''
    )
from public.categories c
where c.id = rc.category_id
  and c.code = 'general_labourer'
  and rc.business_id is null
  and rc.effective_from = date '2026-11-01';

update public.rate_cards rc
set allowances = rc.allowances || '[{"name": "Furniture carter allowance", "pay_cents": 73, "when": "each_hour", "after_hours": null}]'::jsonb,
    notes = replace(
      rc.notes,
      'Not in these rates: furniture carter allowance, $27.39 a week, if it applies. To confirm with the accountant: ordinary hours 5:30 am to 6:30 pm, and overtime after 7.6 hours a day for casuals.',
      'Furniture carter allowance, $27.39 a week: a 38th of it, rounded up to $0.73, for each hour paid.'
    )
from public.categories c
where c.id = rc.category_id
  and c.code = 'removalist_offsider'
  and rc.business_id is null
  and rc.effective_from = date '2026-11-01'
  and not rc.allowances @> '[{"name": "Furniture carter allowance"}]';
