import {
  CalendarCheck,
  Handshake,
  ReceiptText,
  ShieldCheck,
} from "lucide-react";
import Image from "next/image";

import { Container } from "@/components/layout/container";
import { WaysIn } from "@/components/layout/ways-in";
import { brand } from "@/config/brand";
import crew from "@/images/crew-ladder-tools-wet-vacuum.webp";

/** Each one is something the app or our team really does. */
const POINTS = [
  { icon: ShieldCheck, text: "ID, right to work and tickets checked" },
  { icon: ReceiptText, text: "See the full price before you book" },
  { icon: Handshake, text: "No sign-up or placement fees" },
  { icon: CalendarCheck, text: "Workers paid every week" },
];

/**
 * The first screen (owner, 23/12/2026): what we are, what we specialise in,
 * and the two ways in, beside a crew ready for work. On phones the words
 * and both buttons come first.
 */
export function HomeHero() {
  return (
    <section aria-labelledby="hero-title" className="bg-card lg:px-6 lg:pt-6">
      <div className="relative isolate mx-auto max-w-[100rem] overflow-hidden bg-deep text-deep-foreground [--ring:var(--deep-foreground)] lg:rounded-[2rem]">
        <Container className="relative z-10 lg:flex lg:min-h-[34rem] lg:items-center 2xl:min-h-[38rem]">
          <div className="pt-9 sm:pt-14 lg:w-[54%] lg:py-14">
            <h1 id="hero-title" className="font-extrabold tracking-[-0.035em]">
              <span className="flex items-center gap-2.5 text-lg font-semibold tracking-normal sm:text-xl">
                <span
                  aria-hidden
                  className="size-3 rounded-full bg-highlight"
                />
                Labour hire in {brand.area}
              </span>{" "}
              <span className="mt-4 block text-[min(10.4vw,4.25rem)] leading-[1.05] text-highlight lg:text-[min(4.7vw,4.5rem)]">
                You get the crew.
              </span>{" "}
              <span className="block text-[min(10.4vw,4.25rem)] leading-[1.05] lg:text-[min(4.7vw,4.5rem)]">
                We do the payroll.
              </span>
            </h1>
            <p className="mt-5 max-w-xl text-xl leading-snug font-bold text-balance sm:text-2xl lg:mt-6 lg:max-w-[30rem]">
              We specialise in emergency response and restoration labour: water,
              fire, storm and mould.
            </p>
            <p className="mt-3 max-w-xl text-lg text-balance text-deep-foreground/90 lg:max-w-[29rem]">
              We supply labourers, cleaners and removalist offsiders too. We
              employ them all, and handle their wages, super and tax.
            </p>
            <WaysIn className="mt-7" />
          </div>
        </Container>
        <div className="relative isolate mt-7 lg:absolute lg:right-0 lg:bottom-0 lg:mt-0 lg:w-[52%]">
          {/* The logo's dot, big, with the crew in front of it. */}
          <span
            aria-hidden
            className="absolute top-[14%] left-[4%] -z-10 aspect-square w-[92%] rounded-full bg-primary lg:-top-[12%] lg:left-[3%] lg:w-[110%]"
          />
          <Image
            src={crew}
            alt="Three workers in orange workwear carrying a ladder, a tool bag and a wet vacuum"
            sizes="(min-width: 1600px) 832px, (min-width: 1024px) 52vw, 100vw"
            preload
            fetchPriority="high"
            className="h-auto w-full"
          />
        </div>
      </div>
      <Container>
        <ul className="grid grid-cols-2 gap-x-6 gap-y-5 py-8 xl:flex xl:justify-between xl:py-9">
          {POINTS.map(({ icon: Icon, text }) => (
            <li
              key={text}
              className="flex items-start gap-3 text-sm font-semibold text-deep sm:text-base"
            >
              <Icon
                className="mt-0.5 size-5 shrink-0 text-primary sm:size-6"
                aria-hidden
              />
              {text}
            </li>
          ))}
        </ul>
      </Container>
    </section>
  );
}
