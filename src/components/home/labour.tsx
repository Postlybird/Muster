import { CalendarDays, Check, IdCard, Star, UserRound } from "lucide-react";
import Image, { type StaticImageData } from "next/image";
import Link from "next/link";

import { ExampleCard } from "@/components/home/example-card";
import { IndustryIcon } from "@/components/industries/industry-icon";
import { Wordmark } from "@/components/layout/brand-mark";
import { Container } from "@/components/layout/container";
import { SectionTitle } from "@/components/layout/section-title";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { ExampleWorker, LabourBox } from "@/config/example-jobs";
import { businessNav } from "@/config/navigation";
import casey from "@/images/worker-cleaner-face.jpg";
import robin from "@/images/worker-cleaner-smiling-face.jpg";
import jamie from "@/images/worker-orange-vest-face.jpg";
import alex from "@/images/worker-white-hard-hat-face.jpg";
import sam from "@/images/worker-yellow-hard-hat-face.jpg";
import { cn } from "@/lib/utils";

const PEOPLE: Record<
  ExampleWorker,
  { photo: StaticImageData; stars: string; reliable: number }
> = {
  "Sam K.": { photo: sam, stars: "4.9", reliable: 98 },
  "Alex M.": { photo: alex, stars: "4.8", reliable: 97 },
  "Jamie R.": { photo: jamie, stars: "4.7", reliable: 96 },
  "Casey L.": { photo: casey, stars: "4.9", reliable: 99 },
  "Robin T.": { photo: robin, stars: "4.8", reliable: 97 },
};

const MENU = businessNav.flatMap((group) => group.items);

/**
 * A job as the business that posted it sees it, with who has accepted, and
 * on computers the app's own menu beside it.
 */
function ExampleJob({ job }: { job: LabourBox["job"] }) {
  return (
    <ExampleCard
      label="Example job"
      className="xl:grid xl:grid-cols-[11rem_1fr]"
    >
      <div className="border-b xl:border-r xl:border-b-0">
        <p className="flex items-center gap-2.5 px-5 pt-5 pb-3.5 text-sm text-muted-foreground sm:px-7 xl:px-5 xl:pt-6">
          <Wordmark className="h-5 text-deep" />
          Business
        </p>
        <ul
          aria-hidden
          className="hidden px-2.5 pb-4 text-sm xl:block [&_svg]:size-4"
        >
          {MENU.map(({ href, label, icon: Icon }) => (
            <li
              key={href}
              className={cn(
                "flex h-9 items-center gap-2.5 rounded-lg px-2.5",
                href === "/business/jobs" &&
                  "bg-primary-soft font-semibold text-deep",
              )}
            >
              <Icon />
              {label}
            </li>
          ))}
        </ul>
      </div>
      <div className="px-5 pt-4 pb-3 sm:px-7 sm:pt-5 xl:pt-7">
        <p className="text-xl leading-snug font-bold tracking-tight text-balance sm:text-[1.375rem]">
          {job.title}
        </p>
        <ul className="mt-2.5 flex flex-wrap gap-x-5 gap-y-1.5 text-[0.9375rem] text-muted-foreground [&_svg]:size-4.5 [&_svg]:shrink-0 [&_svg]:text-primary">
          <li className="flex items-center gap-2">
            <CalendarDays aria-hidden />
            {job.when}
          </li>
          {job.ticket ? (
            <li className="flex items-center gap-2">
              <IdCard aria-hidden />
              {job.ticket}
            </li>
          ) : null}
        </ul>
        <p className="mt-4 rounded-xl bg-primary-soft px-3.5 py-2.5 font-bold text-deep">
          2 of 3 booked
        </p>
        <ul className="mt-1 divide-y [&>li]:flex [&>li]:items-center [&>li]:gap-3.5 [&>li]:py-3">
          {job.accepted.map((name) => {
            const { photo, stars, reliable } = PEOPLE[name];
            return (
              <li
                key={name}
                className="duration-500 fill-mode-both nth-2:delay-200 motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-bottom-3"
              >
                <span className="relative shrink-0">
                  <Image
                    src={photo}
                    alt=""
                    width={64}
                    height={64}
                    className="size-12 rounded-full ring-1 ring-border"
                  />
                  <span className="absolute -right-1 -bottom-1 grid size-5.5 place-items-center rounded-full border-2 border-card bg-success text-card">
                    <Check className="size-3" strokeWidth={4} aria-hidden />
                  </span>
                </span>
                <p className="text-[1.0625rem] leading-snug">
                  <strong>{name}</strong> accepted
                  <span className="mt-0.5 flex items-center gap-1 text-sm text-muted-foreground">
                    <Star
                      className="size-3.5 fill-current text-highlight"
                      aria-hidden
                    />
                    {stars}
                    <span className="sr-only"> stars</span> · {reliable}%
                    reliable
                  </span>
                </p>
              </li>
            );
          })}
          <li>
            <span className="grid size-12 shrink-0 place-items-center rounded-full border-[1.5px] border-dashed border-input text-input">
              <UserRound className="size-5" aria-hidden />
            </span>
            <p className="text-[1.0625rem] leading-snug">
              1 spot open
              <span className="mt-0.5 block text-sm text-muted-foreground">
                Qualified workers can accept
              </span>
            </p>
          </li>
        </ul>
      </div>
    </ExampleCard>
  );
}

/**
 * Who people can hire, in boxes, and what happens in the app (owner,
 * 24/12/2026). Pressing a box shows that work's example job; no box opens a
 * page of its own. It starts on other work than restoration, which the first
 * screen is about.
 */
export function Labour({ boxes }: { boxes: LabourBox[] }) {
  const first = boxes.find((box) => box.code !== "restoration") ?? boxes[0];
  return (
    <section
      id="labour"
      aria-labelledby="labour-title"
      className="border-t py-14 sm:py-20"
    >
      <Container>
        <SectionTitle
          id="labour-title"
          title="Where do you need a hand?"
          className="max-w-none text-center"
        >
          <p className="text-balance">
            Labour hire by the shift. Pick a type of work to see an example job
            in our app.
          </p>
        </SectionTitle>
        <Tabs
          defaultValue={first?.code}
          className="mt-7 gap-7 sm:mt-10 sm:gap-10"
        >
          <TabsList
            aria-label="Kinds of work"
            className="h-auto flex-wrap gap-3 bg-transparent p-0 sm:gap-4"
          >
            {boxes.map(({ code, label, icon }) => (
              <TabsTrigger
                key={code}
                value={code}
                className="h-auto min-h-14 flex-initial gap-3 rounded-2xl border-[1.5px] border-deep bg-card px-3 py-2 text-left text-base leading-tight font-bold whitespace-normal text-deep hover:bg-primary-soft data-[state=active]:bg-primary-soft data-[state=active]:text-deep data-[state=active]:shadow-none data-[state=active]:outline-3 data-[state=active]:-outline-offset-3 data-[state=active]:outline-deep data-[state=active]:outline-solid sm:min-h-16 sm:px-5 sm:text-lg xl:px-6"
              >
                <IndustryIcon
                  name={icon}
                  className="size-6.5 stroke-[1.75] sm:size-7 [&_:is(circle,rect)]:stroke-highlight [&.lucide-droplets>:first-child]:stroke-highlight"
                />
                {label}
              </TabsTrigger>
            ))}
          </TabsList>
          <div className="grid gap-8 rounded-[2rem] bg-linear-to-br from-deep to-primary p-4 pt-8 pb-7 text-deep-foreground [--ring:var(--deep-foreground)] sm:p-10 lg:grid-cols-[5fr_8fr] lg:items-center lg:gap-14 lg:p-14 xl:grid-cols-[4fr_9fr]">
            {boxes.map(({ code, workTypes, summary, job }) => (
              <TabsContent
                key={code}
                value={code}
                forceMount
                className="space-y-5 rounded-3xl focus-visible:outline-solid data-[state=inactive]:hidden lg:col-start-2 lg:row-start-1"
              >
                <ExampleJob job={job} />
                <div className="px-1.5 sm:px-0">
                  <p className="font-semibold">
                    Who you can hire: {workTypes.join(", ")}
                  </p>
                  <p className="mt-1 text-deep-foreground/90">{summary}</p>
                </div>
              </TabsContent>
            ))}
            <div className="px-1.5 sm:px-0 lg:col-start-1 lg:row-start-1">
              <h3 className="text-[1.75rem] leading-[1.1] font-extrabold tracking-tight sm:text-4xl">
                <span className="inline-block">Post a shift.</span>{" "}
                <span className="inline-block">See who accepts.</span>
              </h3>
              <p className="mt-3 text-deep-foreground/90 sm:text-lg">
                Qualified workers nearby see it in the app. The first to accept
                are booked, or you choose from those who apply.
              </p>
              <Button
                asChild
                size="lg"
                variant="highlight"
                className="mt-6 h-13 w-full px-8 sm:w-auto"
              >
                <Link href="/register/business">Hire staff</Link>
              </Button>
            </div>
          </div>
        </Tabs>
      </Container>
    </section>
  );
}
