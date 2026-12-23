import "server-only";

import { cache } from "react";

import { industrySlug } from "@/lib/industries";
import { createClient } from "@/lib/supabase/server";

import { standardWeekdayPay, workTypesWithRates } from "./pricing";

export type PublicWorkType = {
  /** The work type's code, which doesn't change when it's renamed. */
  code: string;
  name: string;
  description: string;
  /** False while it waits for its pay rates: it can't be booked yet. */
  bookable: boolean;
};

export type PublicIndustry = {
  code: string;
  /** Its page: /industries/<slug>. */
  slug: string;
  name: string;
  summary: string;
  description: string;
  icon: string;
  workTypes: PublicWorkType[];
};

/**
 * Active industries and their active work types, for the website. Read as
 * the visitor (the catalogues are public), once per request; which work
 * types have pay rates comes from src/server/pricing.ts.
 */
export const listIndustries = cache(async (): Promise<PublicIndustry[]> => {
  const supabase = await createClient();
  const [{ data, error }, withRates] = await Promise.all([
    supabase
      .from("industries")
      .select(
        "code, name, summary, description, icon, categories(id, code, name, description, sort_order, active, archived_at)",
      )
      .eq("active", true)
      .is("archived_at", null)
      .order("sort_order"),
    workTypesWithRates().catch((problem: unknown) => {
      // Without rates every work type shows as bookable; say why.
      console.error(problem);
      return null;
    }),
  ]);
  if (error) {
    // The pages still work without the list; say why it's missing.
    console.error(`Couldn't read industries: ${error.message}`);
    return [];
  }
  return (data ?? []).map((industry) => ({
    code: industry.code,
    slug: industrySlug(industry.code),
    name: industry.name,
    summary: industry.summary,
    description: industry.description,
    icon: industry.icon,
    workTypes: industry.categories
      .filter((c) => c.active && !c.archived_at)
      .sort(
        (a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name),
      )
      .map((c) => ({
        code: c.code,
        name: c.name,
        description: c.description,
        bookable: withRates ? withRates.has(c.id) : true,
      })),
  }));
});

/**
 * One industry by its page address, or null. With no list at all, something
 * is wrong on our side, so say so: search engines drop a page that's "not
 * found", but come back after an error.
 */
export async function getIndustry(
  slug: string,
): Promise<PublicIndustry | null> {
  const industries = await listIndustries();
  if (industries.length === 0) throw new Error("There are no industries");
  return industries.find((i) => i.slug === slug) ?? null;
}

/**
 * Whether the website leads with restoration, our speciality: while people
 * can book it. A list that couldn't be read doesn't count, so a passing
 * fault never takes it off the site.
 */
export async function leadsWithRestoration(): Promise<boolean> {
  const industries = await listIndustries();
  return (
    industries.length === 0 ||
    industries.some(
      ({ code, workTypes }) =>
        code === "restoration" && workTypes.some(({ bookable }) => bookable),
    )
  );
}

/**
 * Today's lowest weekday pay for the work people can book, in cents ("from
 * $34.09 an hour"). Null when no rate card is in effect.
 */
export async function lowestWeekdayPay(): Promise<number | null> {
  const bookable = (await listIndustries()).flatMap((industry) =>
    industry.workTypes.filter((workType) => workType.bookable),
  );
  return standardWeekdayPay(...bookable.map((workType) => workType.code));
}
