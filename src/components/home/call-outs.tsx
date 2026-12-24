import { BellRing } from "lucide-react";
import Link from "next/link";

import { Container } from "@/components/layout/container";
import { Button } from "@/components/ui/button";
import { launchWords } from "@/domain/launch";
import { launchNotice } from "@/server/launch";
import { getAllSettings } from "@/server/settings";

/** Urgent work: what a call-out does, with today's extra pay and times. */
export async function CallOuts() {
  const [settings, launchWhen] = await Promise.all([
    getAllSettings(),
    launchNotice(),
  ]);
  return (
    <section
      id="call-outs"
      aria-labelledby="call-outs-title"
      className="py-14 sm:py-20"
    >
      <Container>
        <div className="grid items-center gap-6 rounded-3xl bg-highlight-soft p-6 sm:p-9 lg:grid-cols-[1fr_auto] lg:gap-12">
          <div className="flex flex-col gap-4 sm:flex-row sm:gap-6">
            <span className="grid size-12 shrink-0 place-items-center rounded-full bg-highlight text-highlight-foreground">
              <BellRing className="size-6" aria-hidden />
            </span>
            <div className="max-w-3xl space-y-3">
              <h2
                id="call-outs-title"
                className="text-2xl font-extrabold tracking-tight text-balance text-deep sm:text-3xl"
              >
                Storm overnight, or someone off sick? Post a call-out.
              </h2>
              <p className="text-foreground sm:text-lg">
                {launchWhen
                  ? `${launchWords(launchWhen).start} From then, at`
                  : "At"}{" "}
                any hour, we message qualified workers nearby who take
                call-outs, by app notification or email. If your call-out
                isn&apos;t filled in {settings.callout_alert_minutes} minutes,
                we tell you and alert our team.
              </p>
              <p className="text-muted-foreground">
                Call-outs cost more, as the worker earns{" "}
                {settings.urgent_loading_pct.pay}% more an hour. We check new
                businesses first, so sign up before you need us.
              </p>
            </div>
          </div>
          <Button
            asChild
            size="lg"
            className="h-13 px-8 sm:ml-18 sm:justify-self-start lg:ml-0"
          >
            <Link href="/register/business">Hire staff</Link>
          </Button>
        </div>
      </Container>
    </section>
  );
}
