import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { notFound } from "next/navigation";

import { CallOuts } from "@/components/home/call-outs";
import { YouAndShifta } from "@/components/home/you-and-shifta";
import { IndustryCards } from "@/components/industries/industry-cards";
import { JsonLd } from "@/components/json-ld";
import { Container } from "@/components/layout/container";
import { SectionTitle } from "@/components/layout/section-title";
import { QuestionList } from "@/components/questions";
import { Button } from "@/components/ui/button";
import { brand } from "@/config/brand";
import { industryPage } from "@/config/industry-pages";
import { launchWords } from "@/domain/launch";
import { industryFacts } from "@/lib/structured-data";
import { getIndustry, listIndustries } from "@/server/industries";
import { launchNotice } from "@/server/launch";

/** While all of an industry's work types are switched off. */
const NOT_BOOKABLE = "We're not taking bookings for this work at the moment.";

export async function generateMetadata({
  params,
}: PageProps<"/industries/[industry]">): Promise<Metadata> {
  const industry = await getIndustry((await params).industry);
  if (!industry) return {};
  const { title, what, how } = industryPage(industry);
  const when = await launchNotice();
  return {
    title,
    description: `${what} ${when ? launchWords(when).start : how}`,
  };
}

/**
 * An industry's page: who you can book, the jobs they help with, who does
 * what, and its own questions. Restoration, our speciality, has the most.
 */
export default async function IndustryPage({
  params,
}: PageProps<"/industries/[industry]">) {
  const industry = await getIndustry((await params).industry);
  if (!industry) notFound();
  const { link, heading, photo, jobs, questions } = industryPage(industry);
  const bookable = industry.workTypes.filter((type) => type.bookable);
  const later = industry.workTypes.filter((type) => !type.bookable);
  const others = (await listIndustries()).filter(
    (other) => other.code !== industry.code,
  );

  return (
    <main className="flex-1 bg-card">
      <JsonLd data={industryFacts(industry)} />
      <section aria-labelledby="industry-title" className="bg-primary-soft">
        <Container className="grid items-center gap-8 pt-5 pb-10 sm:py-14 lg:grid-cols-[minmax(0,6fr)_minmax(0,5fr)] lg:gap-14 lg:py-16">
          <div className="space-y-4 sm:space-y-6">
            <nav aria-label="Breadcrumb">
              <ol className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm font-medium text-deep">
                {[
                  { href: "/", label: "Home" },
                  { href: "/industries", label: "Industries" },
                ].map((step) => (
                  <li key={step.href} className="flex items-center gap-2">
                    <Link
                      href={step.href}
                      className="underline underline-offset-4 hover:no-underline"
                    >
                      {step.label}
                    </Link>
                    <span aria-hidden>/</span>
                  </li>
                ))}
                <li aria-current="page">{link}</li>
              </ol>
            </nav>
            <h1
              id="industry-title"
              className="text-3xl font-extrabold tracking-tight text-balance text-deep sm:text-5xl"
            >
              {heading}
            </h1>
            <p className="max-w-xl text-foreground sm:text-xl">
              {industry.description || industry.summary}
            </p>
            {industry.workTypes.length === 0 ? (
              <p className="font-semibold sm:text-xl">{NOT_BOOKABLE}</p>
            ) : null}
            <div className="grid grid-cols-2 gap-3 sm:flex">
              <Button asChild size="lg" className="h-13 px-8">
                <Link href="/register/business">Hire staff</Link>
              </Button>
              <Button asChild size="lg" variant="outline" className="h-13 px-8">
                <Link href="/register/worker">Find work</Link>
              </Button>
            </div>
          </div>
          {photo ? (
            <Image
              src={photo.image}
              alt={photo.alt}
              sizes="(min-width: 1280px) 520px, (min-width: 1024px) 42vw, 92vw"
              loading="eager"
              className="aspect-[4/3] w-full rounded-3xl object-cover"
            />
          ) : null}
        </Container>
      </section>

      <section aria-labelledby="work-types-title" className="py-14 sm:py-20">
        <Container className="grid gap-8 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] lg:gap-16">
          <SectionTitle id="work-types-title" title="Who you can book">
            <p>
              You choose the tickets and licences each job needs. Only workers
              who hold them can take it, and we check every ticket.
            </p>
          </SectionTitle>
          <ul className="divide-y self-start border-y">
            {bookable.map((workType) => (
              <li key={workType.code} className="space-y-2 py-6">
                <h3 className="text-xl font-bold text-deep">{workType.name}</h3>
                {workType.description ? (
                  <p className="text-lg text-muted-foreground">
                    {workType.description}
                  </p>
                ) : null}
              </li>
            ))}
            {industry.workTypes.length === 0 ? (
              <li className="py-6 text-lg text-muted-foreground">
                {NOT_BOOKABLE}
              </li>
            ) : null}
            {later.length > 0 ? (
              <li className="space-y-2 py-6 text-muted-foreground">
                <h3 className="font-bold text-deep">Coming later</h3>
                <p>{later.map((workType) => workType.name).join(", ")}</p>
                <p>
                  We don&apos;t have the pay rates for this work yet, so it
                  can&apos;t be booked. Workers can sign up now.
                </p>
              </li>
            ) : null}
          </ul>
        </Container>
      </section>

      {jobs ? (
        <section aria-labelledby="jobs-title" className="pb-14 sm:pb-20">
          <Container className="space-y-10 sm:space-y-14">
            <SectionTitle id="jobs-title" title={jobs.heading} />
            <dl className="grid gap-x-10 gap-y-7 sm:grid-cols-2 xl:grid-cols-4">
              {jobs.items.map((item) => (
                <div key={item.title} className="space-y-1.5">
                  <dt className="flex items-center gap-2.5 text-lg font-bold text-deep">
                    <span
                      aria-hidden
                      className="size-2.5 rounded-full bg-highlight"
                    />
                    {item.title}
                  </dt>
                  <dd className="text-muted-foreground">{item.text}</dd>
                </div>
              ))}
            </dl>
            <CallOuts />
          </Container>
        </section>
      ) : null}

      {questions ? (
        <section aria-labelledby="questions-title" className="pb-14 sm:pb-20">
          <Container className="grid gap-8 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] lg:gap-16">
            <SectionTitle id="questions-title" title={questions.heading}>
              <p>
                <Link
                  href="/faq"
                  className="font-semibold text-primary underline underline-offset-4 hover:no-underline"
                >
                  See every question
                </Link>{" "}
                about hiring through {brand.name}.
              </p>
            </SectionTitle>
            <QuestionList
              questions={questions.items.map((item, index) => ({
                id: `question-${index + 1}`,
                question: item.question,
                answer: <p>{item.answer}</p>,
              }))}
            />
          </Container>
        </section>
      ) : null}

      <YouAndShifta />

      {others.length > 0 ? (
        <section aria-labelledby="others-title" className="py-14 sm:py-20">
          <Container className="space-y-8">
            <SectionTitle id="others-title" title="Other labour we supply" />
            <IndustryCards industries={others} />
          </Container>
        </section>
      ) : null}
    </main>
  );
}
