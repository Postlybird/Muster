import { NextResponse, type NextRequest } from "next/server";

import { releaseOthersDevices } from "@/server/notification-settings";

/**
 * Opening the app (`checkThisDevice()`): which of this browser's or
 * phone's notifications were someone else's, now taken off their account,
 * for the page to turn off too (Codex focused re-check).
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
  return NextResponse.json({ released });
}
