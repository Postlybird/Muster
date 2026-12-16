"use server";

import { revalidatePath } from "next/cache";

import { requireAdmin } from "@/lib/auth";
import { failure, success, type ActionState } from "@/lib/forms";
import { createClient } from "@/lib/supabase/server";
import { saveFailed } from "@/server/errors";
import { sendMessageNow } from "@/server/notifications";

/**
 * Tries a message that couldn't be sent again (Audit 04), say once an
 * email address is fixed, and says how it went.
 */
export async function tryAgain(id: string): Promise<ActionState> {
  await requireAdmin();
  const supabase = await createClient();
  const { data: reset, error } = await supabase.rpc("retry_notification", {
    p_id: id,
  });
  if (error) return saveFailed(error);
  if (!reset) {
    return failure(
      "It isn't waiting any more: it's been sent, or tried again already.",
    );
  }
  const outcome = await sendMessageNow(id);
  revalidatePath("/admin/messages");
  revalidatePath("/admin");
  switch (outcome) {
    case "delivered":
    case "inApp":
      return success("Sent.");
    case "withdrawn":
      return success("It no longer applies, so it wasn't sent.");
    case "gaveUp":
      return failure("It still couldn't be sent. The reason is in the list.");
    default:
      return success("The service didn't take it yet. We'll keep trying.");
  }
}
