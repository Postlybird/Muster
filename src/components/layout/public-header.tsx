import Link from "next/link";

import { Button } from "@/components/ui/button";
import { leadsWithRestoration } from "@/server/industries";

import { BrandMark } from "./brand-mark";
import { Container } from "./container";
import { PublicMenu } from "./public-menu";

/** Our speciality comes first (owner, 23/12/2026) while people can book it. */
const RESTORATION = { href: "/industries/restoration", label: "Restoration" };
const PAGES = [
  { href: "/industries", label: "Industries" },
  { href: "/#how-it-works", label: "How it works" },
  { href: "/#workers", label: "For workers" },
  { href: "/faq", label: "Questions" },
  { href: "/contact", label: "Contact" },
];

/**
 * The public site's header. On computers the pages are across the top; on
 * phones and tablets they're in the menu, with signing in and registering
 * (owner, 01/11/2026).
 */
export async function PublicHeader() {
  const links = (await leadsWithRestoration())
    ? [RESTORATION, ...PAGES]
    : PAGES;
  return (
    <header
      data-site-header
      className="sticky top-(--banner-h) z-30 border-b bg-card/95 backdrop-blur"
    >
      <Container className="flex h-18 items-center justify-between gap-4 sm:h-20">
        <BrandMark size="lg" />
        <div className="flex items-center gap-1 sm:gap-2">
          <nav aria-label="Main" className="hidden items-center gap-1 lg:flex">
            {links.map((link) => (
              <Link
                key={link.href}
                href={link.href}
                className="rounded-lg px-3 py-2 text-sm font-medium text-foreground hover:bg-accent"
              >
                {link.label}
              </Link>
            ))}
          </nav>
          <Button asChild variant="outline" size="sm">
            <Link href="/login">Sign in</Link>
          </Button>
          <Button asChild size="sm" className="hidden sm:inline-flex">
            <Link href="/register">Register</Link>
          </Button>
          <PublicMenu links={links} />
        </div>
      </Container>
    </header>
  );
}
