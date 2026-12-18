"use client";

import { Loader2, LogOut } from "lucide-react";
import { useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { turnOffThisDevice } from "@/lib/this-device";

/**
 * A form post to the sign-out route, which works without JavaScript. With
 * it, this browser or phone first turns its own notifications off and sends
 * which device it was (Codex re-check).
 */
export function SignOutButton({
  className,
  next,
  label = "Sign out",
  prominent = false,
}: {
  className?: string;
  /** Where to go once signed out, instead of the home page. */
  next?: string;
  label?: string;
  /** A full-width button, for a page whose choice it is. */
  prominent?: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const going = useRef(false);

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (going.current) return;
    going.current = true;
    setBusy(true);
    const form = event.currentTarget;
    const devices = await turnOffThisDevice();
    const field = form.elements.namedItem("device");
    if (field instanceof HTMLInputElement) {
      field.value = JSON.stringify(devices);
    }
    form.submit();
  }

  return (
    <form
      action="/auth/sign-out"
      method="post"
      className={className}
      onSubmit={onSubmit}
    >
      <input type="hidden" name="device" defaultValue="" />
      {next ? <input type="hidden" name="next" value={next} /> : null}
      <Button
        type="submit"
        variant={prominent ? "outline" : "ghost"}
        size={prominent ? "lg" : "sm"}
        className={prominent ? "w-full" : undefined}
        disabled={busy}
      >
        {busy ? (
          <Loader2 className="animate-spin" aria-hidden />
        ) : (
          <LogOut aria-hidden />
        )}
        {label}
      </Button>
    </form>
  );
}
