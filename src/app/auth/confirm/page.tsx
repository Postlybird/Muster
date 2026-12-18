import type { Metadata } from "next";
import Link from "next/link";

import { BrandMark } from "@/components/layout/brand-mark";
import { SignOutButton } from "@/components/layout/sign-out-button";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { brand } from "@/config/brand";
import { getSessionUser, signedInHere } from "@/lib/auth";
import { safeNextPath } from "@/lib/redirects";
import { roleHome } from "@/lib/roles";

import { confirmSignIn } from "./actions";
import { confirmPath, isEmailOtpType } from "./otp-types";

export const metadata: Metadata = {
  title: "Sign in",
  robots: { index: false },
};

/**
 * Sign-in links in emails land here. Opening the link does nothing by
 * itself; the person presses "Sign in". Email security scanners and link
 * previews open links automatically, and would otherwise use up the
 * one-time sign-in link before the person gets to it.
 *
 * If someone is already signed in on this device, they carry on, or sign
 * out first: signing out takes the device off their notifications, so the
 * next person doesn't get them (Codex re-check). That's from the session
 * itself, so a profile that can't be read doesn't hide them (Codex pre-pilot
 * re-check).
 */
export default async function ConfirmPage({
  searchParams,
}: PageProps<"/auth/confirm">) {
  const params = await searchParams;
  const tokenHash =
    typeof params.token_hash === "string" ? params.token_hash : "";
  const type = typeof params.type === "string" ? params.type : "";
  const next = typeof params.next === "string" ? params.next : "";
  const valid = tokenHash !== "" && isEmailOtpType(type);
  const here = valid ? await signedInHere() : null;

  if (here === "unknown") {
    return (
      <ConfirmCard
        title="We couldn't check this device"
        description="Try the link again in a minute."
      >
        <Button asChild size="lg" className="w-full">
          <Link href={confirmPath({ tokenHash, type, next })}>Try again</Link>
        </Button>
      </ConfirmCard>
    );
  }

  if (here) {
    const user = await getSessionUser();
    const firstName = user?.fullName?.trim().split(/\s+/)[0] || null;
    return (
      <ConfirmCard
        title="Already signed in"
        description={`${firstName ?? "Someone"} is signed in on this device. If that's you, carry on. If not, sign out first, then sign in with this link.`}
      >
        <div className="space-y-3">
          <Button asChild size="lg" className="w-full">
            <Link href={safeNextPath(next, user ? roleHome[user.role] : "/")}>
              {firstName ? `Continue as ${firstName}` : "Continue"}
            </Link>
          </Button>
          <SignOutButton
            prominent
            label="Sign out first"
            next={confirmPath({ tokenHash, type, next })}
          />
        </div>
      </ConfirmCard>
    );
  }

  return (
    <ConfirmCard
      title={valid ? `Sign in to ${brand.name}` : "This link doesn't work"}
      description={
        valid
          ? "Press the button to finish signing in."
          : "It may be incomplete or out of date. Send yourself a new code instead."
      }
    >
      {valid ? (
        <form action={confirmSignIn}>
          <input type="hidden" name="token_hash" value={tokenHash} />
          <input type="hidden" name="type" value={type} />
          <input type="hidden" name="next" value={next} />
          <Button type="submit" size="lg" className="w-full">
            Sign in
          </Button>
        </form>
      ) : (
        <Button asChild size="lg" className="w-full">
          <Link href="/login">Get a new code</Link>
        </Button>
      )}
    </ConfirmCard>
  );
}

function ConfirmCard({
  title,
  description,
  children,
}: {
  title: string;
  description: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-1 flex-col bg-muted/40">
      <header className="mx-auto flex w-full max-w-md items-center px-4 pt-6">
        <BrandMark />
      </header>
      <main className="mx-auto w-full max-w-md flex-1 px-4 py-6">
        <Card>
          <CardHeader>
            <CardTitle>
              <h1 className="text-2xl font-bold">{title}</h1>
            </CardTitle>
            <CardDescription>{description}</CardDescription>
          </CardHeader>
          <CardContent>{children}</CardContent>
        </Card>
      </main>
    </div>
  );
}
