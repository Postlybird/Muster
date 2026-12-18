import { combineChunks, parse, stringFromBase64URL } from "@supabase/ssr";

import { publicEnv } from "@/lib/env";

/**
 * Who is signed in on this browser now, read from the session cookie, which
 * signing in or out changes at once, on any tab and with or without signal,
 * so a screen loaded for one person isn't acted on once someone else has
 * signed in, as the clock does (Codex pre-pilot re-check). Their account's
 * id, null for nobody, or undefined when the cookie can't be read (the
 * caller then carries on as before, rather than stopping a worker).
 */
export async function signedInNow(): Promise<string | null | undefined> {
  const cookies = parse(document.cookie);
  // Supabase's name for it, split into numbered parts when it's long.
  const name = `sb-${new URL(publicEnv.supabaseUrl).hostname.split(".")[0]}-auth-token`;
  try {
    const value = await combineChunks(name, (part) => cookies[part]);
    if (!value) return null;
    const session = JSON.parse(
      value.startsWith("base64-") ? stringFromBase64URL(value.slice(7)) : value,
    ) as { user?: { id?: unknown } } | null;
    const id = session?.user?.id;
    return typeof id === "string" ? id : undefined;
  } catch {
    return undefined;
  }
}
