import { ChevronDown } from "lucide-react";

import { cn } from "@/lib/utils";

export type Question = {
  /** Links open the page at a question by this: /faq#pay. */
  id: string;
  question: string;
  answer: React.ReactNode;
};

/** Questions that open to their answers, a line between each. */
export function QuestionList({
  questions,
  className,
}: {
  questions: Question[];
  className?: string;
}) {
  return (
    <div className={cn("divide-y border-y", className)}>
      {questions.map((item) => (
        <details key={item.id} id={item.id} className="group">
          <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-4 py-4 text-lg font-semibold text-balance text-deep hover:text-primary [&::-webkit-details-marker]:hidden">
            {item.question}
            <ChevronDown
              className="size-5 shrink-0 text-primary transition-transform group-open:rotate-180"
              aria-hidden
            />
          </summary>
          <div className="max-w-2xl space-y-3 pb-6 text-muted-foreground">
            {item.answer}
          </div>
        </details>
      ))}
    </div>
  );
}
