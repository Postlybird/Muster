import { CircleCheck, ShieldCheck, Star } from "lucide-react";
import Image from "next/image";

import { ExampleCard } from "@/components/home/example-card";
import { Container } from "@/components/layout/container";
import { SectionTitle } from "@/components/layout/section-title";
import { Badge } from "@/components/ui/badge";
import { brand } from "@/config/brand";
import { WORKER_TAGS, type WorkerTag } from "@/domain/ratings";
import photo from "@/images/worker-yellow-hard-hat-portrait.jpg";
import { cn } from "@/lib/utils";

const CHECKS = ["Photo ID", "Right to work", "White Card", "First aid"];
const TAGS: [WorkerTag, number][] = [
  ["punctual", 14],
  ["hard_working", 11],
  ["would_rehire", 9],
];

function Fact({
  title,
  className = "flex flex-wrap gap-2",
  children,
}: {
  title: string;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <div>
      <p className="text-[0.9375rem] font-bold text-deep">{title}</p>
      <ul className={cn("mt-2", className)}>{children}</ul>
    </div>
  );
}

/**
 * What a business sees of a worker, over a band of blue (owner,
 * 24/12/2026). The person is made up and the photo is licensed stock, so it
 * says "Example profile" and carries no quote.
 */
export function WorkerProfile({
  shifts,
}: {
  shifts: { workType: string; shifts: number }[];
}) {
  const done = shifts.reduce((sum, item) => sum + item.shifts, 0);
  return (
    <section
      aria-labelledby="profile-title"
      className="relative isolate pb-12 before:absolute before:inset-x-0 before:bottom-0 before:-z-10 before:h-2/5 before:bg-linear-to-r before:from-primary/65 before:via-primary before:to-deep lg:pb-18"
    >
      <Container className="grid gap-10 min-[72rem]:grid-cols-[16rem_1fr] xl:grid-cols-[4fr_9fr] xl:gap-12">
        <SectionTitle
          id="profile-title"
          title="Know who's turning up"
          className="min-[72rem]:pt-7"
        >
          <p>
            See their ratings, how often they turn up as booked and what
            we&apos;ve checked.
          </p>
        </SectionTitle>
        <ExampleCard
          label="Example profile"
          className="grid grid-cols-[minmax(0,10rem)_1fr] gap-x-3.5 gap-y-5 p-4.5 md:grid-cols-[min(37%,18rem)_1fr] md:gap-x-8 md:p-8"
        >
          <Image
            src={photo}
            alt="Smiling worker in a yellow hard hat and a navy polo shirt"
            sizes="(min-width: 768px) 288px, 160px"
            className="aspect-4/5 w-full rounded-2xl object-cover md:row-span-2 md:h-full"
          />
          <div className="self-center md:self-start">
            <p className="text-[1.625rem] leading-tight font-extrabold tracking-tight text-deep sm:text-[2rem]">
              Sam K.
            </p>
            <ul className="mt-2.5 flex flex-wrap gap-x-7 gap-y-2 text-sm text-muted-foreground sm:text-[0.9375rem] [&_strong]:text-2xl [&_strong]:leading-none [&_strong]:font-extrabold [&_strong]:tracking-tight [&_strong]:text-deep sm:[&_strong]:text-[1.75rem] [&_svg]:size-5.5 [&_svg]:shrink-0">
              <li className="flex items-center gap-1.5 whitespace-nowrap">
                <Star className="fill-current text-highlight" aria-hidden />
                <strong>4.9</strong> <span className="sr-only">stars from</span>{" "}
                26 ratings
              </li>
              <li className="flex items-center gap-1.5 whitespace-nowrap">
                <ShieldCheck className="text-primary" aria-hidden />
                <strong>98%</strong> reliable
              </li>
            </ul>
          </div>
          <div className="col-span-2 space-y-4.5 md:col-span-1 md:col-start-2">
            <Fact
              title={`Checked by ${brand.name}`}
              className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 sm:w-fit sm:gap-x-8"
            >
              {CHECKS.map((check) => (
                <li
                  key={check}
                  className="flex items-center gap-2 text-[0.9375rem]"
                >
                  <CircleCheck
                    className="size-4.5 shrink-0 text-success"
                    aria-hidden
                  />
                  {check}
                </li>
              ))}
            </Fact>
            {done > 0 ? (
              <Fact title={`${done} shifts done`}>
                {shifts.map((item) => (
                  <li
                    key={item.workType}
                    className="flex h-10 items-center gap-2.5 rounded-xl border-[1.5px] border-deep pr-3 pl-1.5 text-[0.9375rem] font-semibold text-deep"
                  >
                    <span className="grid h-6.5 min-w-8 place-items-center rounded-md bg-primary-soft font-extrabold">
                      {item.shifts}
                    </span>
                    {item.workType}
                  </li>
                ))}
              </Fact>
            ) : null}
            <Fact title="What businesses say">
              {TAGS.map(([tag, count]) => (
                <li key={tag}>
                  <Badge variant="neutral" className="px-3 py-1 text-sm">
                    {WORKER_TAGS[tag]} × {count}
                  </Badge>
                </li>
              ))}
            </Fact>
          </div>
        </ExampleCard>
      </Container>
    </section>
  );
}
