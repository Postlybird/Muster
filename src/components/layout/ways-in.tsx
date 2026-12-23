import Link from "next/link";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/** The website's two ways in, for a navy background: hire staff, or find work. */
export function WaysIn({ className }: { className?: string }) {
  return (
    <div className={cn("grid grid-cols-2 gap-3 sm:flex", className)}>
      <Button asChild size="lg" variant="highlight" className="h-13 px-8">
        <Link href="/register/business">Hire staff</Link>
      </Button>
      <Button
        asChild
        size="lg"
        className="h-13 bg-card px-8 text-deep hover:bg-card/90"
      >
        <Link href="/register/worker">Find work</Link>
      </Button>
    </div>
  );
}
