import "server-only";

import type { createAdminClient } from "@/lib/supabase/admin";

type Admin = ReturnType<typeof createAdminClient>;

/** A claim this old is an attempt that stopped part way: it can be taken again. */
const CLAIM_MINUTES = 15;

/**
 * Emails an invoice or credit note once (Codex audit 02). It's claimed
 * first, so two attempts at once (the pay run, an admin's retry and the
 * morning job) can't both send it; if sending fails the claim is let go,
 * for the next attempt. `send` gets a key that's the same for every
 * attempt at this email, for the provider, so an email that went but
 * wasn't recorded as sent isn't sent again (Codex re-check). False when
 * it's been sent or another attempt is sending it.
 */
export async function emailOnce(
  admin: Admin,
  table: "invoices" | "credit_notes",
  id: string,
  to: string,
  send: (idempotencyKey: string) => Promise<void>,
): Promise<boolean> {
  const now = new Date();
  const stale = new Date(now.getTime() - CLAIM_MINUTES * 60_000);
  const { data: claimed, error } = await admin
    .from(table)
    .update({ email_claimed_at: now.toISOString() })
    .eq("id", id)
    .is("emailed_at", null)
    .or(`email_claimed_at.is.null,email_claimed_at.lt.${stale.toISOString()}`)
    .select("id");
  if (error) throw new Error(`Couldn't claim the email: ${error.message}`);
  if (!claimed?.length) return false;
  try {
    await send(`${table}/${id}`);
  } catch (problem) {
    await admin.from(table).update({ email_claimed_at: null }).eq("id", id);
    throw problem;
  }
  // It's gone, so recording it is asked again if the database doesn't
  // answer (Audit 05). If it never does, the claim stays, so it isn't sent
  // again for a while; the morning job sends it again within the email
  // service's 24 hours, which drops the copy and lets it be recorded.
  for (let attempt = 1; ; attempt++) {
    const { error: sentError } = await admin
      .from(table)
      .update({ emailed_to: to, emailed_at: new Date().toISOString() })
      .eq("id", id);
    if (!sentError) return true;
    if (attempt === 3) {
      console.error(`Emailed ${table} ${id} but couldn't record it`, sentError);
      return true;
    }
    await new Promise((resolve) => setTimeout(resolve, attempt * 500));
  }
}
