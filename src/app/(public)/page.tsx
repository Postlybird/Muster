import type { Metadata } from "next";
import Link from "next/link";

import { hiringQuestions } from "@/components/hiring-questions";
import { CallOuts } from "@/components/home/call-outs";
import { ForWorkers } from "@/components/home/for-workers";
import { HomeHero } from "@/components/home/home-hero";
import { Labour } from "@/components/home/labour";
import { WorkerProfile } from "@/components/home/worker-profile";
import { YouAndShifta } from "@/components/home/you-and-shifta";
import { JsonLd } from "@/components/json-ld";
import { Container } from "@/components/layout/container";
import { SectionTitle } from "@/components/layout/section-title";
import { QuestionList, type Question } from "@/components/questions";
import { brand } from "@/config/brand";
import { exampleShifts, labourBoxes } from "@/config/example-jobs";
import { launchWords } from "@/domain/launch";
import { siteFacts } from "@/lib/structured-data";
import {
  leadsWithRestoration,
  listIndustries,
  lowestWeekdayPay,
} from "@/server/industries";
import { launchNotice } from "@/server/launch";
import { getAllSettings } from "@/server/settings";

/** What people ask before they sign up; the rest are at /faq. */
const questions = ({
  launchWhen,
  noShowMinutes,
  minimumAge,
}: {
  launchWhen: string | null;
  noShowMinutes: number;
  minimumAge: number;
}): Question[] => [
  {
    id: "who-employs",
    question: "What is labour hire, and who employs the workers?",
    answer: (
      <p>
        Labour hire means you book workers by the shift and we employ them. We
        pay their wages, super and tax. You direct the work on site, and get an
        itemised invoice each week.
      </p>
    ),
  },
  ...hiringQuestions({ launchWhen, noShowMinutes }),
  {
    id: "checks",
    question: "How do you check workers?",
    answer: (
      <p>
        Our team checks photo ID and the right to work in Australia before
        anyone&apos;s first shift, and every ticket or licence a job asks for.
        Then we keep track of when tickets and visas expire.
      </p>
    ),
  },
  {
    id: "visa",
    question: "I'm looking for work. Can I work on a visa?",
    answer: (
      <p>
        Yes, if your visa lets you work, such as a working holiday or student
        visa. We check it with the Department of Home Affairs before your first
        shift. You need to be at least {minimumAge}. It&apos;s free to join, and
        you don&apos;t need an ABN, as you&apos;re our employee.
      </p>
    ),
  },
];

export async function generateMetadata(): Promise<Metadata> {
  const [when, restoration] = await Promise.all([
    launchNotice(),
    leadsWithRestoration(),
  ]);
  return {
    title: {
      absolute: `Labour Hire ${brand.area} | ${restoration ? "Emergency Response & Restoration | " : ""}${brand.name}`,
    },
    description: `${brand.area} labour hire${restoration ? " specialising in emergency response and restoration, plus" : ":"} labourers, cleaners and removalist offsiders. ${when ? launchWords(when).start : "We employ them all."}`,
  };
}

export default async function HomePage() {
  const [industries, settings, launchWhen, payFrom, restoration] =
    await Promise.all([
      listIndustries(),
      getAllSettings(),
      launchNotice(),
      lowestWeekdayPay(),
      leadsWithRestoration(),
    ]);
  const boxes = labourBoxes(industries);

  return (
    <main className="flex-1 bg-card">
      <JsonLd data={siteFacts({ restoration })} />
      <HomeHero restoration={restoration} />
      {boxes.length > 0 ? <Labour boxes={boxes} /> : null}
      <WorkerProfile shifts={exampleShifts(industries)} />
      <CallOuts />
      <YouAndShifta />
      <ForWorkers fromCents={payFrom} restoration={restoration} />
      <section
        aria-labelledby="questions-title"
        className="border-t py-14 sm:py-20"
      >
        <Container className="grid gap-8 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] lg:gap-16">
          <SectionTitle
            id="questions-title"
            title="Questions about labour hire"
          >
            <p>
              Can&apos;t see yours?{" "}
              <Link
                href="/faq"
                className="font-semibold text-primary underline underline-offset-4 hover:no-underline"
              >
                See every question
              </Link>{" "}
              or{" "}
              <Link
                href="/contact"
                className="font-semibold whitespace-nowrap text-primary underline underline-offset-4 hover:no-underline"
              >
                get in touch
              </Link>
              .
            </p>
          </SectionTitle>
          <QuestionList
            questions={questions({
              launchWhen,
              noShowMinutes: settings.no_show_flag_minutes,
              minimumAge: settings.min_worker_age,
            })}
          />
        </Container>
      </section>
    </main>
  );
}
