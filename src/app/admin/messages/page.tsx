import { MailX } from "lucide-react";
import type { Metadata } from "next";

import { EmptyState } from "@/components/empty-state";
import { ActionButton } from "@/components/forms/action-button";
import { PageHeader } from "@/components/page-header";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { UNSENT_DAYS } from "@/domain/notifications";
import { requireAdmin } from "@/lib/auth";
import { formatDateTime } from "@/lib/format";
import { createClient } from "@/lib/supabase/server";

import { tryAgain } from "./actions";

export const metadata: Metadata = { title: "Unsent messages" };

const SHOWN = 200;

const WHO: Record<string, string> = {
  worker: "Worker",
  business_user: "Business",
  admin: "Our team",
};

/**
 * Messages from the last week that couldn't be sent (Audit 04): who, what,
 * when and why, each to try again.
 */
export default async function UnsentMessagesPage() {
  await requireAdmin();
  const supabase = await createClient();
  const now = new Date();
  const since = new Date(
    now.getTime() - UNSENT_DAYS * 86_400_000,
  ).toISOString();
  const [{ data: messages, error }, { count: waiting }] = await Promise.all([
    supabase
      .from("notifications")
      .select(
        "id, title, last_error, gave_up_at, profiles(full_name, email, role)",
      )
      .gte("gave_up_at", since)
      .order("gave_up_at", { ascending: false })
      .limit(SHOWN),
    supabase
      .from("notifications")
      .select("id", { count: "exact", head: true })
      .is("sent_at", null)
      .not("last_error", "is", null),
  ]);
  if (error) throw new Error(`Couldn't load messages: ${error.message}`);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Unsent messages"
        description={`Messages from the last ${UNSENT_DAYS} days that the email, app notification or text service wouldn't take. Put right what's wrong, like an email address, then try again.`}
      />
      {waiting ? (
        <p className="text-sm">
          {waiting === 1
            ? "1 more is waiting to be tried again."
            : `${waiting} more are waiting to be tried again.`}{" "}
          They go by themselves once the service takes them.
        </p>
      ) : null}
      {messages?.length ? (
        <>
          <Table label="Messages that couldn't be sent">
            <TableHeader>
              <TableRow>
                <TableHead>When</TableHead>
                <TableHead>To</TableHead>
                <TableHead>Message</TableHead>
                <TableHead>Why</TableHead>
                <TableHead>
                  <span className="sr-only">Try again</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {messages.map((message) => (
                <TableRow key={message.id}>
                  <TableCell className="whitespace-nowrap">
                    {formatDateTime(message.gave_up_at!)}
                  </TableCell>
                  <TableCell>
                    {message.profiles?.full_name ||
                      message.profiles?.email ||
                      "Unknown"}
                    <span className="block text-xs text-muted-foreground">
                      {WHO[message.profiles?.role ?? ""] ?? ""}
                    </span>
                  </TableCell>
                  <TableCell>{message.title}</TableCell>
                  <TableCell className="text-sm [overflow-wrap:anywhere]">
                    {message.last_error ?? "Not recorded"}
                  </TableCell>
                  <TableCell>
                    <ActionButton
                      action={tryAgain.bind(null, message.id)}
                      size="sm"
                      variant="outline"
                      pendingText="Trying"
                      aria-label={`Try again: ${message.title}`}
                    >
                      Try again
                    </ActionButton>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          {messages.length === SHOWN ? (
            <p className="text-sm text-muted-foreground">
              The latest {SHOWN} are shown.
            </p>
          ) : null}
        </>
      ) : (
        <EmptyState
          icon={MailX}
          title="Nothing unsent"
          description={`Every message from the last ${UNSENT_DAYS} days went, or is still being tried.`}
        />
      )}
    </div>
  );
}
