import "server-only";

import { makePricer, type PricingScope } from "@/domain/pricing";
import { hourlyPayCents, pickRateCard, rateCardFromRow } from "@/domain/rates";
import { sydneyDateKey } from "@/lib/format";
import { loadPricingData } from "@/lib/pricing";
import { createAdminClient } from "@/lib/supabase/admin";

import { getAllSettings } from "./settings";

export type { ShiftQuote, ShiftToPrice } from "@/domain/pricing";

/**
 * Loads what's needed to price shifts for one business, work type, level and
 * state. Rate cards and bill rules are admin-only tables, so they're read
 * with the service-role key; callers only ever get the result.
 */
export async function loadPricing(scope: PricingScope) {
  const [data, settings] = await Promise.all([
    loadPricingData(createAdminClient(), scope),
    getAllSettings(),
  ]);
  return makePricer(scope, { ...data, settings });
}

/**
 * Today's standard weekday pay at level 1, in cents, so the website follows
 * the current rates: the lowest of these work types'. Null when none has a
 * standard rate card in effect.
 */
export async function standardWeekdayPay(
  ...categoryCodes: string[]
): Promise<number | null> {
  const { data } = await createAdminClient()
    .from("rate_cards")
    .select("*, categories!inner(code)")
    .in("categories.code", categoryCodes)
    .is("business_id", null)
    .eq("level", 1)
    .is("archived_at", null);
  const cards = data ?? [];
  const date = sydneyDateKey(new Date());
  const pay = [...new Set(cards.map((card) => card.category_id))].flatMap(
    (categoryId) => {
      const card = pickRateCard(cards, {
        businessId: "",
        categoryId,
        level: 1,
        date,
      });
      return card ? [hourlyPayCents(rateCardFromRow(card), "ordinary")] : [];
    },
  );
  return pay.length > 0 ? Math.min(...pay) : null;
}

/**
 * The work types that can be booked: those with a rate card in effect today
 * or later, the standard one or (with `businessId`) the business's own. Work
 * types still waiting for checked rates (owner, 02/11/2026: the warehouse
 * ones) can't be posted, and the website says they're coming soon. Ids only.
 */
export async function workTypesWithRates(
  businessId?: string,
): Promise<Set<string>> {
  const today = sydneyDateKey(new Date());
  const query = createAdminClient()
    .from("rate_cards")
    .select("category_id, effective_to")
    .is("archived_at", null);
  const { data, error } = businessId
    ? await query.or(`business_id.is.null,business_id.eq.${businessId}`)
    : await query.is("business_id", null);
  if (error) throw new Error(`Couldn't load rate cards: ${error.message}`);
  return new Set(
    (data ?? [])
      .filter((card) => !card.effective_to || card.effective_to >= today)
      .map((card) => card.category_id),
  );
}
