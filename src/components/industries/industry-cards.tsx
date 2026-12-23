import { ArrowRight } from "lucide-react";
import Image from "next/image";
import Link from "next/link";

import { industryPage } from "@/config/industry-pages";
import { cn } from "@/lib/utils";
import type { PublicIndustry } from "@/server/industries";

import { IndustryIcon } from "./industry-icon";

/**
 * A photo, a name and a line for each industry, linking to its page. On
 * phones they're rows, photo first. The whole card is the link's target.
 */
export function IndustryCards({
  industries,
  headingLevel = "h3",
}: {
  industries: PublicIndustry[];
  headingLevel?: "h2" | "h3";
}) {
  const Heading = headingLevel;
  return (
    <ul
      className={cn(
        "grid gap-6 md:gap-y-10",
        industries.length % 4 === 0
          ? "md:grid-cols-2 lg:grid-cols-4"
          : "md:grid-cols-3",
      )}
    >
      {industries.map((industry) => {
        const { link, photo } = industryPage(industry);
        return (
          <li
            key={industry.code}
            className="group relative grid grid-cols-[7rem_1fr] items-center gap-5 md:flex md:flex-col md:items-start"
          >
            {photo ? (
              <Image
                src={photo.image}
                alt={photo.alt}
                sizes="(min-width: 1280px) 380px, (min-width: 768px) 46vw, 112px"
                className="aspect-[4/3] w-full rounded-2xl object-cover md:rounded-3xl"
              />
            ) : (
              <span className="grid aspect-[4/3] w-full place-items-center rounded-2xl bg-primary-soft text-primary md:rounded-3xl">
                <IndustryIcon
                  name={industry.icon}
                  className="size-10 md:size-16"
                />
              </span>
            )}
            <div className="space-y-1.5">
              <Heading className="text-lg leading-snug font-bold text-balance text-deep sm:text-xl">
                <Link
                  href={`/industries/${industry.slug}`}
                  className="outline-none group-hover:text-primary after:absolute after:-inset-2 after:rounded-3xl focus-visible:after:ring-[3px] focus-visible:after:ring-ring"
                >
                  {link}
                  <ArrowRight
                    className="ml-1.5 inline size-4 text-primary transition-transform group-hover:translate-x-0.5"
                    aria-hidden
                  />
                </Link>
              </Heading>
              <p className="text-muted-foreground">{industry.summary}</p>
            </div>
          </li>
        );
      })}
    </ul>
  );
}
