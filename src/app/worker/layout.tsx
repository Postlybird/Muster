import { SignedInGuard } from "@/components/layout/signed-in-guard";
import { requireRole } from "@/lib/auth";

export default async function WorkerLayout({
  children,
}: LayoutProps<"/worker">) {
  const user = await requireRole("worker");
  return <SignedInGuard userId={user.id}>{children}</SignedInGuard>;
}
