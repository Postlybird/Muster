import { ConsoleShell } from "@/components/layout/console-shell";
import { SignedInGuard } from "@/components/layout/signed-in-guard";
import { requireAdmin } from "@/lib/auth";

export default async function AdminLayout({ children }: LayoutProps<"/admin">) {
  const user = await requireAdmin();
  return (
    <SignedInGuard userId={user.id}>
      <ConsoleShell area="admin" areaLabel="Admin" user={user}>
        {children}
      </ConsoleShell>
    </SignedInGuard>
  );
}
