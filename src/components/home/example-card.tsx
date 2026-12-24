import { cn } from "@/lib/utils";

/**
 * A picture of the app on the home page: a white card outlined in navy, with
 * a label on its corner saying it's an example. Search engines leave its
 * made-up names and numbers out of what they quote.
 */
export function ExampleCard({
  label,
  className,
  children,
}: {
  label: string;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <div
      data-nosnippet=""
      className={cn(
        "relative rounded-3xl border-[1.5px] border-deep bg-card text-foreground",
        className,
      )}
    >
      <p className="absolute -top-4 right-4 flex h-8 items-center gap-2 rounded-lg bg-deep px-3.5 text-sm font-semibold text-deep-foreground sm:right-7">
        <span aria-hidden className="size-2 rounded-full bg-highlight" />
        {label}
      </p>
      {children}
    </div>
  );
}
