import { NextResponse, type NextRequest } from "next/server";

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
  return NextResponse.redirect(new URL("/", request.url), { status: 303 });
}
