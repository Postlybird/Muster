/** Whether someone has an authenticator app, as far as Supabase could say. */
export type AppStatus = "set_up" | "not_set_up" | "unknown";

/**
 * From a lookup of someone's authenticator apps. A lookup that failed is
 * "unknown", never "not set up", so a hiccup at Supabase can't make an admin
 * look unprotected (audit 03).
 */
export function appStatus(lookup: {
  data: { factors: { status: string }[] } | null;
  error: unknown;
}): AppStatus {
  if (lookup.error || !lookup.data) return "unknown";
  return lookup.data.factors.some((factor) => factor.status === "verified")
    ? "set_up"
    : "not_set_up";
}
