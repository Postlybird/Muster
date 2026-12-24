import type { PublicIndustry } from "@/server/industries";

/**
 * The home page's boxes, one for each kind of work people can book today,
 * and the example job each one shows (owner, 24/12/2026). The people and
 * jobs are made up, and the page says so ("Example job", "Example profile").
 * The names of the work come from the database.
 */

export type ExampleWorker =
  "Sam K." | "Alex M." | "Jamie R." | "Casey L." | "Robin T.";

/** A day's hours, which stay together when the line wraps. */
const DAY = "7:00\u00a0am\u00a0–\u00a03:30\u00a0pm";

/**
 * Three workers wanted: these two have accepted, and one spot is open. Nobody
 * is on two jobs at once.
 */
type Example = {
  site: string;
  when: string;
  ticket?: string;
  accepted: [ExampleWorker, ExampleWorker];
};

/** With an icon where the industry's own (Admin → Industries) won't do. */
type Words = Example & { label: string; icon?: string };

/** Our words for an industry, by its code, while people can only book this work. */
const OWN: Record<string, Words & { workTypes: string[] }> = {
  restoration: {
    label: "Emergency response & restoration",
    workTypes: ["restoration_labourer", "restoration_technician"],
    site: "Granville office",
    when: `Sun, ${DAY}`,
    accepted: ["Alex M.", "Sam K."],
  },
  construction: {
    label: "Building sites",
    workTypes: ["general_labourer"],
    site: "Penrith townhouses",
    when: `Mon to Fri, ${DAY}`,
    ticket: "White Card",
    accepted: ["Sam K.", "Jamie R."],
  },
  cleaning: {
    label: "Cleaning",
    workTypes: ["commercial_cleaner", "builders_cleaner"],
    site: "Parramatta offices",
    when: "Mon to Fri, 6:00\u00a0pm\u00a0–\u00a010:00\u00a0pm",
    ticket: "Police check",
    accepted: ["Casey L.", "Robin T."],
  },
  warehousing_logistics: {
    label: "Removals",
    icon: "truck",
    workTypes: ["removalist_offsider"],
    site: "Chatswood apartments",
    when: "Sat, 8:00\u00a0am\u00a0–\u00a02:00\u00a0pm",
    accepted: ["Robin T.", "Jamie R."],
  },
};

/** For any other industry, or once other work can be booked in one of ours. */
const OTHER: Example = {
  site: "your site",
  when: `Mon to Fri, ${DAY}`,
  accepted: ["Sam K.", "Alex M."],
};

export type LabourBox = {
  code: string;
  label: string;
  icon: string;
  /** What the work is, in our team's words (Admin → Industries). */
  summary: string;
  /** The names of the work people can book. */
  workTypes: string[];
  job: { title: string } & Omit<Example, "site">;
};

/** A box for each industry with work people can book today. */
export function labourBoxes(industries: PublicIndustry[]): LabourBox[] {
  return industries.flatMap(({ code, name, summary, icon, workTypes }) => {
    const bookable = workTypes.filter((workType) => workType.bookable);
    const [first] = bookable;
    if (!first) return [];
    const own = OWN[code];
    const words: Words =
      own && bookable.every((workType) => own.workTypes.includes(workType.code))
        ? own
        : { ...OTHER, label: name };
    return {
      code,
      label: words.label,
      icon: words.icon ?? icon,
      summary,
      workTypes: bookable.map((workType) => workType.name),
      // Named after its work and its site, as the app names jobs.
      job: {
        title: `${first.name} at ${words.site}`,
        when: words.when,
        ticket: words.ticket,
        accepted: words.accepted,
      },
    };
  });
}

/** The shifts on the example profile, of work people can book today. */
export function exampleShifts(
  industries: PublicIndustry[],
): { workType: string; shifts: number }[] {
  const bookable = industries
    .flatMap((industry) => industry.workTypes)
    .filter((workType) => workType.bookable);
  return ["restoration_labourer", "general_labourer", "builders_cleaner"]
    .flatMap((code) => bookable.find((w) => w.code === code)?.name ?? [])
    .slice(0, 2)
    .map((workType, at) => ({ workType, shifts: at === 0 ? 28 : 18 }));
}
