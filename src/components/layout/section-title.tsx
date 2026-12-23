import { cn } from "@/lib/utils";

/**
 * A section's heading on the website, with a line or two under it. The
 * label above, when there is one, starts with the logo's hi-vis dot.
 */
export function SectionTitle({
  id,
  title,
  label,
  className,
  children,
}: {
  id: string;
  title: React.ReactNode;
  label?: string;
  className?: string;
  children?: React.ReactNode;
}) {
  return (
    <div className={cn("max-w-2xl space-y-4", className)}>
      {label ? (
        <p className="flex items-center gap-2.5 font-semibold text-deep">
          <span aria-hidden className="size-3 rounded-full bg-highlight" />
          {label}
        </p>
      ) : null}
      <h2
        id={id}
        className="text-3xl font-extrabold tracking-tight text-balance text-deep sm:text-4xl lg:text-[2.75rem] lg:leading-[1.1]"
      >
        {title}
      </h2>
      {children ? (
        <div className="space-y-4 text-lg text-muted-foreground">
          {children}
        </div>
      ) : null}
    </div>
  );
}
