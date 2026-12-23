import Link from "next/link";

import { BrandMark } from "@/components/layout/brand-mark";
import { Container } from "@/components/layout/container";

/**
 * Sign-in pages: the website's logo along the top, and the page below.
 * Each page lays itself out (the sign-in page puts an example beside its
 * form on wide screens).
 */
export default function AuthLayout({ children }: LayoutProps<"/">) {
  return (
    <div className="flex flex-1 flex-col">
      <header className="border-b bg-card">
        <Container className="flex h-18 items-center justify-between gap-4 sm:h-20">
          <BrandMark size="lg" />
          <Link
            href="/"
            className="inline-flex min-h-11 items-center text-sm font-medium text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
          >
            Back to the website
          </Link>
        </Container>
      </header>
      <main className="flex-1">
        <Container className="py-10 sm:py-16">{children}</Container>
      </main>
    </div>
  );
}
