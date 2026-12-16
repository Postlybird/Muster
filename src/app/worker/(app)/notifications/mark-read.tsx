"use client";

import { useEffect } from "react";

/** Marks the messages on screen, and older ones, as read once shown. */
export function MarkRead({
  until,
  action,
}: {
  until: string;
  action: (until: string) => Promise<void>;
}) {
  useEffect(() => {
    action(until).catch(() => undefined);
  }, [until, action]);
  return null;
}
