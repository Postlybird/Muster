import type { Metadata } from "next";

import { ConfirmAction } from "@/components/forms/confirm-action";
import { PageHeader } from "@/components/page-header";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { requireAdmin } from "@/lib/auth";
import { appStatus, type AppStatus } from "@/lib/authenticator";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

import { resetAuthenticator } from "./actions";

export const metadata: Metadata = { title: "Admin team" };

const APP_BADGES: Record<
  AppStatus,
  { label: string; variant: "success" | "neutral" | "warning" }
> = {
  set_up: { label: "Set up", variant: "success" },
  not_set_up: { label: "Not set up", variant: "neutral" },
  unknown: { label: "Couldn't check", variant: "warning" },
};

export default async function AdminTeamPage() {
  const me = await requireAdmin();
  // Names and emails with the admin's own access; the secret key only for
  // whether each has an authenticator app, which only Supabase Auth knows.
  const supabase = await createClient();
  const admin = createAdminClient();
  const { data: admins } = await supabase
    .from("profiles")
    .select("id, full_name, email")
    .eq("role", "admin")
    .is("archived_at", null)
    .order("full_name");
  const withApps = await Promise.all(
    (admins ?? []).map(async (person) => ({
      ...person,
      app: appStatus(
        await admin.auth.admin.mfa.listFactors({ userId: person.id }),
      ),
    })),
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title="Admin team"
        description="People with admin access. Each signs in with their email and an authenticator app."
      />
      {withApps.some((person) => person.app === "unknown") ? (
        <Alert variant="warning">
          <AlertDescription>
            We couldn&apos;t check every admin&apos;s authenticator app just
            now. Refresh the page to try again.
          </AlertDescription>
        </Alert>
      ) : null}
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Name</TableHead>
            <TableHead>Email</TableHead>
            <TableHead>Authenticator app</TableHead>
            <TableHead>
              <span className="sr-only">Actions</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {withApps.map((person) => (
            <TableRow key={person.id}>
              <TableCell className="font-medium">
                {person.full_name ?? "No name"}
                {person.id === me.id ? (
                  <span className="text-muted-foreground"> (you)</span>
                ) : null}
              </TableCell>
              <TableCell>{person.email}</TableCell>
              <TableCell>
                <Badge variant={APP_BADGES[person.app].variant}>
                  {APP_BADGES[person.app].label}
                </Badge>
              </TableCell>
              <TableCell className="text-right">
                {person.app === "set_up" && person.id !== me.id ? (
                  <ConfirmAction
                    trigger={
                      <Button variant="outline" size="sm">
                        Reset app
                      </Button>
                    }
                    title={`Reset ${person.full_name ?? "this admin"}'s authenticator app?`}
                    description="Do this if they've lost their phone. They'll set up the app again next time they sign in."
                    confirmLabel="Reset"
                    action={resetAuthenticator.bind(null, person.id)}
                  />
                ) : null}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}
