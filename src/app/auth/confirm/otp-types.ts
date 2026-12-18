import type { EmailOtpType } from "@supabase/supabase-js";

const EMAIL_OTP_TYPES: readonly EmailOtpType[] = [
  "email",
  "signup",
  "magiclink",
  "invite",
  "recovery",
  "email_change",
];

export function isEmailOtpType(value: string): value is EmailOtpType {
  return (EMAIL_OTP_TYPES as readonly string[]).includes(value);
}

/** The sign-in link's own page, to come back to after signing out. */
export function confirmPath(link: {
  tokenHash: string;
  type: string;
  next: string;
}): string {
  const params = new URLSearchParams({
    token_hash: link.tokenHash,
    type: link.type,
  });
  if (link.next) params.set("next", link.next);
  return `/auth/confirm?${params}`;
}
