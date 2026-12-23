import Link from "next/link";

import { brand, legalEntity } from "@/config/brand";
import { industryPage } from "@/config/industry-pages";
import { listIndustries } from "@/server/industries";

import { BrandMark } from "./brand-mark";
import { Container } from "./container";
import { WaysIn } from "./ways-in";

const columns = [
  {
    title: "Businesses",
    links: [
      { href: "/register/business", label: "Hire staff" },
      { href: "/#how-it-works", label: "How it works" },
      { href: "/#call-outs", label: "Call-outs" },
    ],
  },
  {
    title: "Workers",
    links: [
      { href: "/register/worker", label: "Find work" },
      { href: "/#workers", label: "Pay and shifts" },
    ],
  },
  {
    title: brand.name,
    links: [
      { href: "/faq", label: "Questions" },
      { href: "/contact", label: "Contact" },
      { href: "/privacy", label: "Privacy" },
      { href: "/terms", label: "Terms" },
    ],
  },
];

/** The end of every public page: the slogan, the two ways in, and the links. */
export async function PublicFooter() {
  const industries = await listIndustries();
  const all = [
    {
      title: "Labour hire",
      links: industries.map((industry) => ({
        href: `/industries/${industry.slug}`,
        label: industryPage(industry).link,
      })),
    },
    ...columns,
  ];
  return (
    <footer className="bg-deep text-deep-foreground [--ring:var(--deep-foreground)]">
      <Container>
        <div className="flex flex-col gap-7 border-b border-deep-foreground/20 py-12 sm:py-16 md:flex-row md:items-center md:justify-between">
          <div className="space-y-2">
            <p className="text-4xl font-extrabold tracking-tight sm:text-5xl">
              {brand.tagline}
            </p>
            <p className="max-w-md text-lg text-balance text-deep-foreground/85">
              {brand.strapline}
            </p>
          </div>
          <WaysIn />
        </div>
        <div className="grid gap-10 py-10 text-sm sm:py-12 lg:grid-cols-[2fr_5fr]">
          <div className="space-y-3 text-deep-foreground/80">
            <BrandMark tone="light" size="lg" />
            <p>
              © {new Date().getFullYear()}{" "}
              <span className="whitespace-nowrap">{legalEntity()}</span>
              <br />
              ABN {brand.abn}
            </p>
          </div>
          <nav
            aria-label="Footer"
            className="grid grid-cols-2 gap-x-6 gap-y-8 md:grid-cols-4"
          >
            {all.map((column) => (
              <div key={column.title} className="space-y-1">
                <h2 className="font-semibold">{column.title}</h2>
                <ul>
                  {column.links.map((link) => (
                    <li key={link.href}>
                      <Link
                        href={link.href}
                        className="inline-block py-2 text-deep-foreground/80 underline-offset-4 hover:text-deep-foreground hover:underline"
                      >
                        {link.label}
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </nav>
        </div>
      </Container>
    </footer>
  );
}
