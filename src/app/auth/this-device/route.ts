import { NextResponse, type NextRequest } from "next/server";

import { releaseOthersDevices } from "@/server/notification-settings";

/**
 * Opening the app (`checkThisDevice()`): this browser's or phone's
 * notifications that were someone else's come off their account (Codex
 * focused re-check). A 503 if it couldn't check, for the page to try again.
 */
export async function POST(request: NextRequest) {
  const form = await request.formData().catch(() => null);
  const sent = form?.get("device");
  const released = await releaseOthersDevices(
    typeof sent === "string" ? sent : null,
  );
  if (!released) {
    return NextResponse.json({ error: "Couldn't check" }, { status: 503 });
  }
  return new NextResponse(null, { status: 204 });
}
