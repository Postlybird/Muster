import type { Metadata } from "next";
import Link from "next/link";

import { hiringQuestions } from "@/components/hiring-questions";
import { Container } from "@/components/layout/container";
import { PageBand } from "@/components/layout/page-band";
import { QuestionList, type Question } from "@/components/questions";
import { brand } from "@/config/brand";
import { leadsWithRestoration } from "@/server/industries";
import { launchNotice } from "@/server/launch";
import { getAllSettings } from "@/server/settings";

export const metadata: Metadata = {
  title: `Questions About Labour Hire in ${brand.area}`,
  description: `How labour hire with ${brand.name} works: who employs and pays the workers, what we check, what it costs, cancelling, hours and invoices.`,
};

/**
 * Questions workers and businesses ask (brief §7), with today's settings so
 * the numbers stay right.
 */
export default async function FaqPage() {
  const [settings, launchWhen, restoration] = await Promise.all([
    getAllSettings(),
    launchNotice(),
    leadsWithRestoration(),
  ]);
  const workers: Question[] = [
    {
      id: "employer",
      question: "Who employs me?",
      answer: (
        <p>
          We do. You work as our casual employee: we pay your wages and super,
          take out your tax, and workers&apos; compensation is our
          responsibility. The business you&apos;re sent to directs the work on
          site.
        </p>
      ),
    },
    {
      id: "sign-up",
      question: "How do I sign up?",
      answer: (
        <p>
          Sign up with your email address, then add your mobile number, details,
          right to work, photo ID, the work you do and your tickets. You can do
          it all on your phone, in your own time. We check everything and let
          you know when you&apos;re ready to work. You need to be at least{" "}
          {settings.min_worker_age}.
        </p>
      ),
    },
    {
      id: "documents",
      question: "What do I need?",
      answer: (
        <>
          <p>
            Photo ID (a driver licence or passport) and proof of your right to
            work: an Australian passport or birth or citizenship certificate, or
            your visa details so we can check them with the Department of Home
            Affairs.
          </p>
          <p>
            Add the tickets and licences you hold, like a White Card
            {restoration ? " or IICRC water, fire or mould tickets" : null}.
            Each business chooses what its jobs need, and some ask for a
            National Police Check no older than{" "}
            {settings.police_check_max_age_months} months.
          </p>
        </>
      ),
    },
    {
      id: "abn",
      question: "Do I need an ABN?",
      answer: (
        <p>
          No. You&apos;re an employee, not a contractor. You give your tax file
          number, super and bank details to our payroll provider when you start;
          we never keep them ourselves.
        </p>
      ),
    },
    {
      id: "pay",
      question: "How much am I paid, and when?",
      answer: (
        <p>
          Every shift shows its hourly pay before you accept, with higher rates
          for weekends, public holidays, nights, overtime and call-outs. Pay
          rates are based on the award, from the Fair Work pay guides. We pay
          weekly for the hours approved the week before.
        </p>
      ),
    },
    {
      id: "shifts",
      question: "How do shifts work?",
      answer: (
        <p>
          You see work you&apos;re qualified for, within the distance you
          choose, with the suburb, pay, hazards and protective gear before you
          accept. Some businesses pick from the people who apply; others take
          the first people to accept. Once you&apos;re booked you see the
          address and who to report to, and we remind you the day before and two
          hours before.
        </p>
      ),
    },
    {
      id: "cancelling",
      question: "What if I can't make a shift?",
      answer: (
        <p>
          Cancel in the app as early as you can, so we can find someone else.
          Cancelling within {settings.worker_late_cancel_hours} hours of the
          start, or not turning up, lowers your reliability score. Your account
          goes on hold after {settings.no_show_suspend_count} no-shows in{" "}
          {settings.no_show_window_days} days, while we talk it through with
          you.
        </p>
      ),
    },
    {
      id: "clocking-in",
      question: "How do I clock in?",
      answer: (
        <p>
          On your phone, at the site. We check you&apos;re close by, usually
          within {settings.geofence_radius_m} metres, and ask why if you&apos;re
          further away. No signal? It&apos;s saved and sent when you&apos;re
          back online.
        </p>
      ),
    },
    {
      id: "safety",
      question: "What if something's unsafe?",
      answer: (
        <p>
          Every job lists its hazards and the protective gear you need before
          you accept. If something on site is unsafe, tap &ldquo;Report a safety
          issue&rdquo; on the shift screen. It reaches our team straight away.
        </p>
      ),
    },
  ];

  const businesses: Question[] = [
    {
      id: "how-it-works",
      question: "How does it work?",
      answer: (
        <p>
          We&apos;re a labour hire provider. The workers are our employees and
          we supply them to you. You direct the work on site. Pay, super,
          workers&apos; compensation, tax and the checks are our responsibility.
        </p>
      ),
    },
    {
      id: "who-can-sign-up",
      question: "Who can sign up?",
      answer: (
        <p>
          Australian businesses with an active ABN and work in {brand.area}. We
          look up your ABN, you add your sites and accept our services
          agreement, and we check your details before you post work.
        </p>
      ),
    },
    ...(restoration
      ? [
          {
            id: "restoration",
            question: "Do you do the restoration work yourselves?",
            answer: (
              <p>
                No. We supply restoration labourers and technicians to
                restoration companies, insurance builders and facility managers,
                and they run the job. Is your own home damaged? If a life is at
                risk, call 000. For help in a flood or storm, call the NSW SES
                on 132&nbsp;500. Then call your insurer or a restoration
                company.
              </p>
            ),
          },
        ]
      : []),
    ...hiringQuestions({
      launchWhen,
      noShowMinutes: settings.no_show_flag_minutes,
    }),
    {
      id: "checks",
      question: "How do you check workers?",
      answer: (
        <p>
          We check photo ID, right to work (including visa checks with the
          Department of Home Affairs), tickets and, when a job needs one, a
          police check. We watch expiry dates: once a ticket runs out, its
          holder can&apos;t take jobs that need it, and our team checks any
          shift they&apos;re already booked on.
        </p>
      ),
    },
    {
      id: "tickets",
      question: "Which tickets and licences can I ask for?",
      answer: (
        <>
          <p>
            You choose them when you post, such as a White Card, first aid,
            asbestos awareness, a driver licence or a police check. Only workers
            who hold what you ask for, checked by our team, can take the shift.
          </p>
          {restoration ? (
            <p>
              For restoration, you can ask for IICRC tickets: water damage
              (WRT), structural drying (ASD), mould (AMRT), fire and smoke
              (FSRT) or odour control (OCT). Technicians don&apos;t all hold
              them, so ask for the ones your job needs.
            </p>
          ) : null}
        </>
      ),
    },
    {
      id: "choosing",
      question: "Can I choose who works for me?",
      answer: (
        <p>
          Yes. Pick from the people who apply, or let the first qualified
          workers book. Add people you like to your favourites to offer them
          work first, and block anyone you don&apos;t want back.
        </p>
      ),
    },
    {
      id: "business-safety",
      question: "Who looks after safety?",
      answer: (
        <p>
          We both do. Before you post, you tell us the hazards on site, the
          controls in place and the protective gear needed, so workers know
          before they accept. You keep the workplace safe and give a site
          induction; as the employer we check workers&apos; tickets and act on
          every safety report.
        </p>
      ),
    },
    {
      id: "business-cancelling",
      question: "What if I need to cancel?",
      answer: (
        <p>
          Cancel in the app and we tell the workers. It&apos;s free more than{" "}
          {settings.business_late_cancel_hours} hours before the start. After
          that, we charge {settings.business_late_cancel_charge_hours} hours for
          each booked worker, or at least four if they&apos;ve already arrived.
        </p>
      ),
    },
    {
      id: "timesheets",
      question: "How do timesheets and invoices work?",
      answer: (
        <p>
          Workers clock in and out on their phones. You approve the hours, or
          query them, within {settings.auto_approve_hours} hours; after that
          they&apos;re approved automatically. Each week we send an invoice for
          the hours approved, with a line for each worker and shift.
        </p>
      ),
    },
  ];

  return (
    <main className="flex-1 bg-card">
      <PageBand title="Questions about labour hire">
        About hiring through {brand.name} and working with us. Can&apos;t find
        what you need?{" "}
        <Link
          href="/contact"
          className="whitespace-nowrap text-primary underline"
        >
          Contact us
        </Link>
        .
      </PageBand>
      <Container className="grid gap-12 py-12 sm:py-16 lg:grid-cols-2 lg:gap-16">
        {[
          { id: "businesses", title: "Hiring workers", questions: businesses },
          { id: "workers", title: "Working with us", questions: workers },
        ].map(({ id, title, questions }) => (
          <section key={id} aria-labelledby={id} className="space-y-6">
            <h2
              id={id}
              className="text-3xl font-extrabold tracking-tight text-deep"
            >
              {title}
            </h2>
            <QuestionList questions={questions} />
          </section>
        ))}
      </Container>
    </main>
  );
}
