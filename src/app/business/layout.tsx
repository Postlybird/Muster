import { ConsoleShell } from "@/components/layout/console-shell";
import { SignedInGuard } from "@/components/layout/signed-in-guard";
import { getMyBusiness } from "@/server/businesses";

export default async function BusinessLayout({
  children,
}: LayoutProps<"/business">) {
  const { user, role } = await getMyBusiness();
  return (
    <SignedInGuard userId={user.id}>
      <ConsoleShell
        area="business"
        areaLabel="Business"
        user={user}
        supervisor={role === "supervisor"}
      >
        {children}
      </ConsoleShell>
    </SignedInGuard>
  );
}
