import { NextResponse, type NextRequest } from "next/server";

import { safeNextPath } from "@/lib/redirects";
import { createClient } from "@/lib/supabase/server";
import { takeThisDeviceOff } from "@/server/notification-settings";

export async function POST(request: NextRequest) {
  // The devices the page says this is, besides the cookie (Codex re-check).
  const form = await request.formData().catch(() => null);
  const sent = form?.get("device");
  // While still signed in, as only they can take their device off.
  await takeThisDeviceOff(typeof sent === "string" ? sent : null);
  const supabase = await createClient();
  await supabase.auth.signOut();
  // Back to a sign-in link someone else opened, say (Codex re-check).
  const next = form?.get("next");
  return NextResponse.redirect(
    new URL(
      safeNextPath(typeof next === "string" ? next : null, "/"),
      request.url,
    ),
    { status: 303 },
  );
}
