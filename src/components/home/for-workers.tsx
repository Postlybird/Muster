import { Check } from "lucide-react";
import Image from "next/image";
import Link from "next/link";

import { Container } from "@/components/layout/container";
import { SectionTitle } from "@/components/layout/section-title";
import { Button } from "@/components/ui/button";
import { brand } from "@/config/brand";
import photo from "@/images/worker-hard-hat-smiling.jpg";
import { formatCents } from "@/lib/format";

/** Working with us, each one as the app and the rate cards have it. */
const POINTS = [
  "See the pay, the suburb and the hours before you say yes",
  "Choose the shifts you want, as close to home as you like",
  "At least 4 hours' pay for every shift you work",
  "You're our employee, so no ABN and no invoices",
];

/** The workers' side of the page: what it's like, and what it pays. */
export function ForWorkers({
  fromCents,
  restoration,
}: {
  fromCents: number | null;
  restoration: boolean;
}) {
  return (
    <section
      id="workers"
      aria-labelledby="workers-title"
      className="py-14 sm:py-20"
    >
      <Container className="grid items-center gap-10 md:grid-cols-2 lg:gap-16">
        <div className="space-y-7">
          <SectionTitle
            id="workers-title"
            label="Looking for work?"
            title={`Casual work in ${brand.area}, paid every week`}
          >
            <p>
              {restoration ? "Restoration, labouring" : "Labouring"}, cleaning
              and removals, by the shift.
            </p>
          </SectionTitle>
          {fromCents === null ? null : (
            <p className="text-muted-foreground">
              <span className="block text-lg text-foreground">
                From{" "}
                <strong className="text-3xl font-extrabold tracking-tight text-deep sm:text-4xl">
                  {formatCents(fromCents)}
                </strong>{" "}
                an hour, plus super
              </span>
              Weekday pay before tax, casual loading included. More for
              weekends, public holidays, overtime and call-outs.
            </p>
          )}
          <ul className="space-y-3.5">
            {POINTS.map((point) => (
              <li
                key={point}
                className="flex items-start gap-3 text-lg text-foreground"
              >
                <Check
                  className="mt-1 size-5 shrink-0 text-success"
                  aria-hidden
                />
                {point}
              </li>
            ))}
          </ul>
          <Button asChild size="lg" className="h-13 w-full px-8 sm:w-auto">
            <Link href="/register/worker">Find work</Link>
          </Button>
        </div>
        <Image
          src={photo}
          alt="A smiling worker in a hi-vis vest and gloves tipping a hard hat"
          sizes="(min-width: 1280px) 560px, (min-width: 768px) 45vw, 92vw"
          className="aspect-square w-full rounded-3xl object-cover"
        />
      </Container>
    </section>
  );
}
