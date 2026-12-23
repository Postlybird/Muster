import { ArrowRight } from "lucide-react";
import Image from "next/image";
import Link from "next/link";

import { Container } from "@/components/layout/container";
import { SectionTitle } from "@/components/layout/section-title";
import { brand } from "@/config/brand";
import photo from "@/images/flooded-room-with-mould.jpg";

import { CallOuts } from "./call-outs";

/** What the two restoration work types cover (scripts/seed/data). */
const DAMAGE = [
  {
    title: "Water and flood",
    text: "Strip-outs, drying equipment and moisture readings.",
  },
  {
    title: "Fire and smoke",
    text: "Clearing debris, packing out contents, and soot and smoke clean-ups.",
  },
  {
    title: "Storm damage",
    text: "Clearing debris, stripping out soaked materials and drying.",
  },
  {
    title: "Mould",
    text: "Clean-ups to your remediation plan and site controls.",
  },
];

/** Our speciality (owner, 23/12/2026), with call-outs for urgent jobs. */
export function Restoration() {
  return (
    <section
      id="restoration"
      aria-labelledby="restoration-title"
      className="border-t py-14 sm:py-20"
    >
      <Container className="space-y-10 sm:space-y-14">
        <div className="grid items-center gap-8 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)] lg:gap-16">
          <Image
            src={photo}
            alt="A flooded room, with mould climbing the wall by the door"
            sizes="(min-width: 1280px) 540px, (min-width: 1024px) 50vw, 92vw"
            className="aspect-[4/3] w-full rounded-3xl object-cover object-[20%_90%] md:aspect-[2/1] lg:aspect-auto lg:h-full lg:self-stretch"
          />
          <div className="space-y-7">
            <SectionTitle
              id="restoration-title"
              label="Our speciality"
              title="Labour for emergency response and restoration"
            >
              <p>
                Extra hands for restoration companies, insurance builders and
                facility managers in {brand.area}. We supply restoration
                labourers and technicians, and you run the job.
              </p>
            </SectionTitle>
            <dl className="divide-y border-y">
              {DAMAGE.map(({ title, text }) => (
                <div
                  key={title}
                  className="py-3.5 sm:grid sm:grid-cols-[10.5rem_1fr] sm:gap-4"
                >
                  <dt className="font-bold text-deep">{title}</dt>
                  <dd className="text-muted-foreground">{text}</dd>
                </div>
              ))}
            </dl>
            <p className="text-muted-foreground">
              Need IICRC water, fire or mould tickets? Ask for them, and only
              workers whose tickets we&apos;ve checked can take the shift.
            </p>
            <Link
              href="/industries/restoration"
              className="inline-flex min-h-11 items-center gap-1.5 font-semibold text-primary underline-offset-4 hover:underline"
            >
              More about restoration labour hire
              <ArrowRight className="size-4" aria-hidden />
            </Link>
          </div>
        </div>
        <CallOuts />
      </Container>
    </section>
  );
}
