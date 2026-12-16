"use server";

import { z } from "zod";

import { requireRole } from "@/lib/auth";
import { allRows } from "@/lib/supabase/all-rows";
import { createClient } from "@/lib/supabase/server";

/**
 * Marks the worker's messages up to the newest they've been shown as read,
 * older ones included, so the unread number clears (Audit 04).
 */
export async function markRead(until: string): Promise<void> {
  const user = await requireRole("worker");
  const parsed = z.iso.datetime({ offset: true }).safeParse(until);
  if (!parsed.success) return;
  const supabase = await createClient();
  const unread = await allRows("unread messages", (from, to) =>
    supabase
      .from("notifications")
      .select("id")
      .eq("profile_id", user.id)
      .is("read_at", null)
      .lte("created_at", parsed.data)
      .order("id")
      .range(from, to),
  );
  if (unread.length === 0) return;
  await supabase.rpc("mark_notifications_read", {
    p_ids: unread.map((message) => message.id),
  });
}
