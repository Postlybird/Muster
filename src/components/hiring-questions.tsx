import type { Question } from "@/components/questions";
import { launchWords } from "@/domain/launch";

/** Questions about hiring that the home page and /faq both answer. */
export const hiringQuestions = ({
  launchWhen,
  noShowMinutes,
}: {
  /** When shifts start, while the launch notice is on. */
  launchWhen: string | null;
  /** How long after the start we ask about someone who hasn't clocked in. */
  noShowMinutes: number;
}): Question[] => [
  {
    id: "cost",
    question: "What does it cost?",
    answer: (
      <p>
        An hourly rate for each worker, which covers their pay and super, the
        costs of employing them, and our fee. Before you post, you see the
        estimated cost of the hours you need, GST included. Your invoice is for
        the hours approved, at least four a shift for each worker, plus any
        award allowances. Overtime, nights, weekends, public holidays and
        call-outs cost more. There are no sign-up, monthly or placement fees.
      </p>
    ),
  },
  {
    id: "speed",
    question: "How quickly can I get someone?",
    answer: (
      <p>
        {launchWhen
          ? `${launchWords(launchWhen).start} From then, matching`
          : "Matching"}{" "}
        workers can apply as soon as you post the job. If it&apos;s urgent, post
        a call-out: at any hour, we message qualified workers nearby who take
        call-outs. The first to accept are booked, or you can choose from the
        workers who apply. We can&apos;t promise to fill every shift. New here?
        We check every business before its first job goes live, so sign up
        before you need us.
      </p>
    ),
  },
  {
    id: "no-show",
    question: "What if a worker doesn't turn up?",
    answer: (
      <p>
        You don&apos;t pay for them. If someone hasn&apos;t clocked in{" "}
        {noShowMinutes} minutes after the start, we message you. Report it in
        the app, and post a call-out if you still need a worker.
      </p>
    ),
  },
];
