import { Check } from "lucide-react";

import { Container } from "@/components/layout/container";
import { SectionTitle } from "@/components/layout/section-title";
import { brand } from "@/config/brand";
import { getAllSettings } from "@/server/settings";

type Side = { title: string; text: string };

/** Who does what, step by step. Each is something we really do. */
const STEPS: { you: Side; us: Side }[] = [
  {
    you: {
      title: "You post the job",
      text: "The work, the site, the times, the hazards and any tickets it needs.",
    },
    us: {
      title: "We estimate the cost",
      text: "You see it before you post, GST included. Your invoice is for the hours approved.",
    },
  },
  {
    you: {
      title: "You choose who comes",
      text: "Pick from the workers who apply, or let the first qualified workers book.",
    },
    us: {
      title: "We check every worker",
      text: "Photo ID and right to work before their first shift, and the tickets you ask for.",
    },
  },
  {
    you: {
      title: "You run the day",
      text: "Workers clock in and out on their phones. You approve everyone's hours in one go.",
    },
    us: {
      title: "We pay the crew",
      text: "Their wages, super and tax. You get an itemised invoice each week.",
    },
  },
];

function SideCell({ side }: { side: Side }) {
  return (
    <>
      <h3 className="text-xl font-bold sm:text-2xl">{side.title}</h3>
      <p className="mt-1.5 sm:text-lg">{side.text}</p>
    </>
  );
}

/**
 * How it works, as one picture: what you do on the left, what we do on the
 * right, and a hi-vis number joining each pair. On phones each pair stacks.
 */
export async function YouAndShifta() {
  const { business_late_cancel_hours: cancelHours } = await getAllSettings();
  const facts = [
    "No lock-in contracts",
    `No charge if you cancel more than ${cancelHours}\u00a0hours ahead`,
    "Found someone great? Employ them yourself, with no placement fee",
  ];
  return (
    <section
      id="how-it-works"
      aria-labelledby="how-it-works-title"
      className="border-y bg-background py-14 sm:py-20"
    >
      <Container className="space-y-10 sm:space-y-12">
        <SectionTitle
          id="how-it-works-title"
          title={
            <>
              <span className="inline-block">You run the job.</span>{" "}
              <span className="inline-block">We employ the crew.</span>
            </>
          }
          className="md:mx-auto md:max-w-none md:text-center"
        />
        <div className="md:overflow-hidden md:rounded-[2rem] md:border md:bg-card">
          <div
            aria-hidden
            className="hidden text-lg font-bold md:grid md:grid-cols-2"
          >
            <p className="px-10 pt-8 text-deep lg:px-14">You</p>
            <p className="bg-deep px-14 pt-8 text-highlight lg:px-16">
              {brand.name}
            </p>
          </div>
          <ol className="space-y-5 md:space-y-0">
            {STEPS.map(({ you, us }, index) => (
              <li
                key={you.title}
                className="group relative overflow-hidden rounded-3xl border md:grid md:grid-cols-2 md:rounded-none md:border-0"
              >
                <div className="bg-card p-6 pb-8 text-muted-foreground md:px-10 md:py-6 md:pr-16 md:group-last:pb-12 lg:pl-14 [&_h3]:text-deep">
                  <SideCell side={you} />
                </div>
                <div className="relative bg-deep p-6 pt-8 text-deep-foreground/85 md:py-6 md:pr-10 md:pl-14 md:group-last:pb-12 lg:pl-16 [&_h3]:text-deep-foreground">
                  <span
                    aria-hidden
                    className="absolute -top-5 left-6 grid size-10 place-items-center rounded-full bg-highlight text-lg font-extrabold text-highlight-foreground ring-4 ring-card md:top-6 md:-left-5"
                  >
                    {index + 1}
                  </span>
                  <SideCell side={us} />
                </div>
              </li>
            ))}
          </ol>
        </div>
        <ul className="flex flex-col gap-3 font-semibold text-deep md:flex-row md:flex-wrap md:justify-center md:gap-x-10">
          {facts.map((fact) => (
            <li key={fact} className="flex items-start gap-2.5">
              <Check
                className="mt-0.5 size-5 shrink-0 text-success"
                aria-hidden
              />
              {fact}
            </li>
          ))}
        </ul>
      </Container>
    </section>
  );
}
