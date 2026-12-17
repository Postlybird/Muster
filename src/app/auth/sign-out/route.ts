import { NextResponse, type NextRequest } from "next/server";

import { createClient } from "@/lib/supabase/server";
import { takeThisDeviceOff } from "@/server/notification-settings";

export async function POST(request: NextRequest) {
  // While still signed in, as only they can take their device off.
  await takeThisDeviceOff();
  const supabase = await createClient();
  await supabase.auth.signOut();
  return NextResponse.redirect(new URL("/", request.url), { status: 303 });
}
