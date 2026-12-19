import { brand, contactLine } from "./brand";

/**
 * Every message we send people (brief §5). This registry is the source of
 * truth for what each message is, who gets it and its words: admins can
 * change a template's title and text (stored in `notification_templates`),
 * and each template's placeholders say what can go in it.
 *
 * `{{link}}`, `{{brand}}` and `{{contact}}` work in every template. Put
 * `{{link}}` at the end of a worker message: texts and emails show it, and
 * in the app and push notifications it becomes a tap instead.
 */

export type Audience = "worker" | "business" | "admin";

export type NotificationCategory =
  | "urgent_work"
  | "bookings"
  | "reminders"
  | "timesheets"
  | "tickets"
  | "account"
  | "applicants"
  | "on_the_day"
  | "safety"
  | "checks";

export type CategoryDefinition = {
  label: string;
  help: string;
  /** Always sent: it can't be turned off. */
  critical: boolean;
};

export const NOTIFICATION_CATEGORIES: Record<
  NotificationCategory,
  CategoryDefinition
> = {
  urgent_work: {
    label: "Urgent call-outs",
    help: "Urgent work near you that needs someone fast, at any hour.",
    critical: false,
  },
  bookings: {
    label: "Bookings and cancellations",
    help: "When someone is booked, or a booking is cancelled.",
    critical: true,
  },
  reminders: {
    label: "Shift reminders",
    help: "The day before, and two hours before each shift.",
    critical: false,
  },
  timesheets: {
    label: "Timesheets",
    help: "Hours to approve, changes and queries.",
    critical: false,
  },
  tickets: {
    label: "Tickets and visa",
    help: "Before your tickets or visa expire, so you can keep working.",
    critical: true,
  },
  account: {
    label: "Your account",
    help: "Checks, approvals and anything that affects your account.",
    critical: true,
  },
  applicants: {
    label: "Applicants",
    help: "Your first applicant for a job, and when a job is fully booked.",
    critical: false,
  },
  on_the_day: {
    label: "On the day",
    help: "When someone booked hasn't clocked in.",
    critical: false,
  },
  safety: {
    label: "Safety reports",
    help: "Safety issues workers report on site.",
    critical: true,
  },
  checks: {
    label: "Checks",
    help: "Bookings that no longer pass the rules, workers whose visa limits their hours being booked, VEVO re-checks due, and each week's pay run to check.",
    critical: true,
  },
};

/** The categories each kind of user can choose to hear about. */
export const CATEGORIES_FOR: Record<Audience, NotificationCategory[]> = {
  worker: [
    "urgent_work",
    "bookings",
    "reminders",
    "timesheets",
    "tickets",
    "account",
  ],
  business: ["applicants", "bookings", "on_the_day", "timesheets", "account"],
  admin: ["safety", "checks"],
};

export type TemplateDefinition = {
  audience: Audience;
  category: NotificationCategory;
  /** Its name on the admin templates page. */
  label: string;
  /** When it's sent. */
  when: string;
  /** Sent straight away, even in quiet hours. */
  urgent?: boolean;
  /** Its own placeholders, each with an example for previews. */
  values: Record<string, string>;
  /**
   * Placeholders kept off phone screens, like an address: any sentence
   * with one is left out of push notifications and the app's list, however
   * the wording is changed (Codex re-check), and none goes in the heading.
   * Emails and texts keep them.
   */
  privateValues?: readonly string[];
  /**
   * What a business or our team wrote, like a note on changed hours, which
   * could say anything (a customer's name or number): left out of the
   * heading, push notifications and the app's list, which keep the rest of
   * its sentence (Codex pre-pilot re-check). The worker reads it on the page
   * the message opens; emails keep it.
   */
  freeText?: readonly string[];
  /** Email subject, or the heading of a push notification. */
  title: string;
  body: string;
};

function define<V extends Record<string, string>>(
  template: Omit<TemplateDefinition, "values"> & { values: V },
) {
  return template;
}

/** Filled in for every template (examples for previews). */
export const SHARED_VALUES = {
  brand: brand.name,
  link: "https://example.com/worker/shifts/…",
  contact: contactLine(),
} as const;

export const TEMPLATES = {
  // Workers: bookings and reminders
  booked: define({
    audience: "worker",
    category: "bookings",
    label: "Booked",
    when: "A business books the worker, or they're first in.",
    values: {
      work: "Commercial cleaner",
      business: "Westside Cleaning",
      suburb: "Blacktown",
      shifts: "Wed 4 Nov, 7:00 am to 3:00 pm",
    },
    title: "You're booked",
    body: "You're booked: {{work}} for {{business}} in {{suburb}}, {{shifts}}. See the address and who to report to: {{link}}",
  }),
  short_rest_worker: define({
    audience: "worker",
    category: "bookings",
    label: "Too little rest before the next shift",
    when: "The worker clocks out too late to have the rest between shifts before their next one.",
    values: {
      work: "General labourer",
      business: "Westside Cleaning",
      shift: "Thu 5 Nov, 7:00 am to 3:00 pm",
      rest: "10 hours",
      from: "9:40 am",
    },
    title: "Less than {{rest}} before your next shift",
    body: "Your next shift, {{work}} for {{business}} on {{shift}}, starts less than {{rest}} after you clocked out. To have {{rest}} off, start it at {{from}} or later: we've let {{business}} know. {{link}}",
  }),
  shifts_cancelled: define({
    audience: "worker",
    category: "bookings",
    label: "Shifts cancelled by the business",
    when: "A business cancels shifts the worker is booked on.",
    urgent: true,
    values: {
      business: "Westside Cleaning",
      work: "Commercial cleaner",
      suburb: "Blacktown",
      shifts: "Wed 4 Nov, 7:00 am to 3:00 pm",
      reason: "The site isn't ready yet.",
    },
    freeText: ["reason"],
    title: "Shift cancelled",
    body: "Cancelled: {{business}} has cancelled {{work}} in {{suburb}}, {{shifts}}. {{reason}} Sorry for the change. Details, and other work you can take: {{link}}",
  }),
  removed_from_shift: define({
    audience: "worker",
    category: "bookings",
    label: "Taken off a shift by our team",
    when: "Our team takes a worker off a booked shift, say because a ticket it needs expires first.",
    urgent: true,
    values: {
      business: "Westside Cleaning",
      work: "Commercial cleaner",
      suburb: "Blacktown",
      shifts: "Wed 4 Nov, 7:00 am to 3:00 pm",
      reason: "Your White Card expires before then.",
    },
    freeText: ["reason"],
    title: "You're off a shift",
    body: "Our team has taken you off {{work}} for {{business}} in {{suburb}}, {{shifts}}. {{reason}} It doesn't count against your reliability. Details: {{link}}",
  }),
  reminder_day_before: define({
    audience: "worker",
    category: "reminders",
    label: "Reminder the day before",
    when: "About 24 hours before a booked shift, unless it's booked for later the same day.",
    values: {
      work: "Commercial cleaner",
      business: "Westside Cleaning",
      when: "on Wed 4 Nov from 7:00 am",
      address: "12 Main St, Blacktown",
      report_to: "Report to Sam Lee on 0491 570 006.",
    },
    privateValues: ["address", "report_to"],
    title: "Upcoming shift",
    body: "Reminder: {{work}} for {{business}} {{when}}. Go to {{address}}. {{report_to}} Details: {{link}}",
  }),
  reminder_soon: define({
    audience: "worker",
    category: "reminders",
    label: "Reminder two hours before",
    when: "Two hours before a booked shift.",
    urgent: true,
    values: {
      work: "Commercial cleaner",
      business: "Westside Cleaning",
      when: "today from 7:00 am",
      address: "12 Main St, Blacktown",
      report_to: "Report to Sam Lee on 0491 570 006.",
    },
    privateValues: ["address", "report_to"],
    title: "Starting soon",
    body: "Starting soon: {{work}} for {{business}} {{when}}. Go to {{address}}. {{report_to}} Details: {{link}}",
  }),
  urgent_offer: define({
    audience: "worker",
    category: "urgent_work",
    label: "Urgent call-out",
    when: "Urgent work is posted that the worker can take (if they opted in).",
    urgent: true,
    values: {
      work: "Restoration technician",
      suburb: "Manly",
      when: "Wed 4 Nov from 7:00 am",
      pay: "About $310.50 with the call-out rate.",
      how: "First in gets it",
    },
    title: "Urgent work near you",
    body: "Urgent work: {{work}} in {{suburb}}, {{when}}. {{pay}} {{how}}: {{link}}",
  }),
  booking_at_risk: define({
    audience: "worker",
    category: "bookings",
    label: "Booking no longer passes the rules",
    when: "A booked shift won't pass the rules on the day, say because a ticket it needs expires first.",
    urgent: true,
    values: {
      work: "Commercial cleaner",
      business: "Westside Cleaning",
      when: "on Wed 4 Nov from 7:00 am",
      problem: "a ticket the job needs expires before then",
    },
    title: "Your booking needs attention",
    body: "Your booking for {{work}} with {{business}} {{when}} can't go ahead as it is: {{problem}}. Our team will be in touch. See your shift: {{link}}",
  }),

  // Workers: timesheets
  hours_changed: define({
    audience: "worker",
    category: "timesheets",
    label: "Hours changed by the business",
    when: "A business changes or enters a worker's hours.",
    values: {
      business: "Westside Cleaning",
      day: "Wed 4 Nov",
      site: "Blacktown office tower",
      hours: "7:00 am to 2:30 pm, 30 min break",
      note: '"You left at 2:30."',
    },
    freeText: ["note"],
    title: "Your hours were changed",
    body: "{{business}} set your hours for {{day}} at {{site}} to {{hours}}. {{note}} If that's not right, query them: {{link}}",
  }),
  hours_queried: define({
    audience: "worker",
    category: "timesheets",
    label: "Hours queried by the business",
    when: "A business queries a worker's hours with our team.",
    values: {
      business: "Westside Cleaning",
      day: "Wed 4 Nov",
      site: "Blacktown office tower",
    },
    title: "Your hours were queried",
    body: "{{business}} has queried your hours for {{day}} at {{site}}. Our team will look into it. Add your side: {{link}}",
  }),
  query_settled_worker: define({
    audience: "worker",
    category: "timesheets",
    label: "Query settled (to the worker)",
    when: "Our team settles a query about hours.",
    values: {
      day: "Wed 4 Nov",
      site: "Blacktown office tower",
      outcome: "the hours are 7:00 am to 2:30 pm, 30 min break",
      resolution: "The supervisor confirmed you stayed until 2:30.",
    },
    freeText: ["resolution"],
    title: "Your query is settled",
    body: "We've settled the query about your hours for {{day}} at {{site}}: {{outcome}}. {{resolution}} {{link}}",
  }),

  // Workers: tickets and visa
  ticket_expiring: define({
    audience: "worker",
    category: "tickets",
    label: "Ticket expiring",
    when: "Before a ticket expires (the expiry warning days setting).",
    values: { ticket: "White Card", date: "04/11/2026" },
    title: "Your ticket expires soon",
    body: "Your {{ticket}} expires on {{date}}. Add the renewed one so you can keep taking work that needs it: {{link}}",
  }),
  ticket_expired: define({
    audience: "worker",
    category: "tickets",
    label: "Ticket expired",
    when: "The day a ticket expires.",
    values: { ticket: "White Card", date: "04/11/2026" },
    title: "Your ticket has expired",
    body: "Your {{ticket}} expired on {{date}}. You can't take work that needs it until you add a current one: {{link}}",
  }),
  visa_expiring: define({
    audience: "worker",
    category: "tickets",
    label: "Visa expiring",
    when: "Before a worker's visa expires (the expiry warning days setting).",
    values: { date: "04/11/2026" },
    title: "Your visa expires soon",
    body: "Your visa expires on {{date}}. If you have a new one, update your right to work details so we can check it and you can keep working: {{link}}",
  }),
  visa_expired: define({
    audience: "worker",
    category: "tickets",
    label: "Visa expired",
    when: "The day a worker's visa expires.",
    values: { date: "04/11/2026" },
    title: "Your visa has expired",
    body: "Your visa expired on {{date}}, so you can't take shifts until we've checked your new one. Update your right to work details: {{link}}",
  }),

  // Workers: account
  no_show: define({
    audience: "worker",
    category: "account",
    label: "No-show recorded",
    when: "A business reports a worker didn't come.",
    values: {
      business: "Westside Cleaning",
      work: "Commercial cleaner",
      suburb: "Blacktown",
    },
    title: "No-show reported",
    body: "{{business}} reported you didn't come to {{work}} in {{suburb}}. If that's not right, contact us.",
  }),
  no_show_suspended: define({
    audience: "worker",
    category: "account",
    label: "No-show recorded, account on hold",
    when: "A no-show puts the worker's account on hold.",
    values: {
      business: "Westside Cleaning",
      work: "Commercial cleaner",
      suburb: "Blacktown",
    },
    title: "Your account is on hold",
    body: "{{business}} reported you didn't come to {{work}} in {{suburb}}. With your recent no-shows, your account is on hold and you can't take new shifts. We'll be in touch.",
  }),
  no_show_excused: define({
    audience: "worker",
    category: "account",
    label: "No-show excused",
    when: "Our team decides a reported no-show shouldn't count.",
    values: {
      business: "Westside Cleaning",
      work: "Commercial cleaner",
      suburb: "Blacktown",
    },
    title: "No-show excused",
    body: "We've looked into the no-show reported for {{work}} for {{business}} in {{suburb}}. It won't count against your reliability.",
  }),
  hold_lifted: define({
    audience: "worker",
    category: "account",
    label: "Account no longer on hold",
    when: "Our team lifts the hold on a worker's account.",
    values: {},
    title: "You can take shifts again",
    body: "Your account is no longer on hold, so you can take shifts again. Find work: {{link}}",
  }),
  photo_rejected: define({
    audience: "worker",
    category: "account",
    label: "Photo not accepted",
    when: "Our team asks a worker for a new photo.",
    values: { reason: "Your face needs to be clearly visible." },
    freeText: ["reason"],
    title: "Please change your photo",
    body: "Please change your photo. {{reason}} Open the app to upload a new one.",
  }),
  id_rejected: define({
    audience: "worker",
    category: "account",
    label: "ID not accepted",
    when: "Our team couldn't check a worker's ID.",
    values: { reason: "The photo of your licence is blurry." },
    freeText: ["reason"],
    title: "We couldn't check your ID",
    body: "We couldn't check your ID. {{reason}} Open the app to upload new photos.",
  }),
  rights_rejected: define({
    audience: "worker",
    category: "account",
    label: "Right to work not confirmed",
    when: "Our team couldn't confirm a worker's right to work.",
    values: { reason: "VEVO shows no work rights for that visa." },
    freeText: ["reason"],
    title: "We couldn't confirm your right to work",
    body: "We couldn't confirm your right to work. {{reason}} Open the app to fix it.",
  }),
  ticket_rejected: define({
    audience: "worker",
    category: "account",
    label: "Ticket not accepted",
    when: "Our team couldn't accept a ticket.",
    values: { ticket: "White Card", reason: "The card number is cut off." },
    freeText: ["reason"],
    title: "We couldn't accept your ticket",
    body: "We couldn't accept your {{ticket}}. {{reason}} Open the app to fix it.",
  }),
  ticket_verified: define({
    audience: "worker",
    category: "account",
    label: "Ticket verified",
    when: "Our team verifies a ticket for an active worker.",
    values: { ticket: "White Card" },
    title: "Ticket verified",
    body: "Your {{ticket}} is verified.",
  }),
  payroll_invite: define({
    audience: "worker",
    category: "account",
    label: "Payroll invitation",
    when: "Our team adds the worker to payroll.",
    values: {},
    title: "Check your email",
    body: "Check your email for an invitation from our payroll provider to add your tax, super and bank details.",
  }),
  fair_work_statements: define({
    audience: "worker",
    category: "account",
    label: "Fair Work information statements",
    when: "A worker accepts their employment paperwork. Sent by email, so they keep a copy.",
    values: {
      fwis_link: "https://www.fairwork.gov.au/FWIS",
      ceis_link: "https://www.fairwork.gov.au/ceis",
    },
    title: "Your Fair Work information statements",
    body: "As your employer, we must give you these two statements from the Fair Work Ombudsman. Keep this email to read them any time.\n\nFair Work Information Statement: {{fwis_link}}\n\nCasual Employment Information Statement: {{ceis_link}}",
  }),
  casual_statement_reissue: define({
    audience: "worker",
    category: "account",
    label: "Casual Employment Information Statement, again",
    when: "A worker has been with us 6 months, then 12 months, then every year. Sent by email, as the law asks.",
    values: {
      months: "12",
      ceis_link: "https://www.fairwork.gov.au/ceis",
    },
    title: "Your Casual Employment Information Statement",
    body: "You've been with us for {{months}} months, so here's the Casual Employment Information Statement from the Fair Work Ombudsman again: {{ceis_link}}\n\nIt explains your rights as a casual employee, including how to ask to become permanent.",
  }),
  activated: define({
    audience: "worker",
    category: "account",
    label: "Ready to work",
    when: "Our team activates a worker.",
    values: {},
    title: "You're ready to work",
    body: "You're verified and ready to work. Open the app to find shifts.",
  }),
  launch_open_worker: define({
    audience: "worker",
    category: "account",
    label: "We're open (workers)",
    when: "An admin emails everyone that we're open for shifts, once each (owner, 20/11/2026).",
    values: {},
    title: "{{brand}} is open for shifts",
    body: "Good news: {{brand}} is now open for shifts. Once we've checked your details, you can pick up shifts near you: {{link}}",
  }),

  // Businesses
  first_applicant: define({
    audience: "business",
    category: "applicants",
    label: "First applicant",
    when: "The first worker applies for a job (to whoever posted it, or the owners once they've left).",
    values: {
      work: "Commercial cleaner",
      site: "Blacktown office tower",
      shifts: "Wed 4 Nov, 7:00 am to 3:00 pm",
    },
    title: "Your first applicant: {{work}} at {{site}}",
    body: "Someone has applied for {{work}} at {{site}} ({{shifts}}).\n\nSee their rating, reliability and tickets, and book who you want: {{link}}",
  }),
  job_filled: define({
    audience: "business",
    category: "applicants",
    label: "All booked",
    when: "Every shift of a First in job is booked.",
    values: {
      work: "Commercial cleaner",
      site: "Blacktown office tower",
      start: "Wed 4 Nov at 7:00 am",
    },
    title: "All booked: {{work}} at {{site}}",
    body: "Every shift of {{work}} at {{site}} is now booked, starting {{start}}.\n\nSee who's coming and their mobile numbers: {{link}}",
  }),
  worker_cancelled: define({
    audience: "business",
    category: "bookings",
    label: "Worker can't make it",
    when: "A booked worker cancels.",
    values: {
      worker: "Priya P.",
      work: "Commercial cleaner",
      site: "Blacktown office tower",
      shifts: "Wed 4 Nov, 7:00 am to 3:00 pm",
    },
    title: "{{worker}} can't make it: {{work}} at {{site}}",
    body: "{{worker}} has cancelled {{shifts}} at {{site}}. We've offered the shift to other workers who match.\n\nSee who's booked: {{link}}",
  }),
  short_rest_business: define({
    audience: "business",
    category: "bookings",
    label: "Worker needs a later start",
    when: "A worker booked with you clocks out of their last shift too late to have the rest between shifts before yours.",
    values: {
      worker: "Priya P.",
      site: "Blacktown office tower",
      shift: "Thu 5 Nov, 7:00 am to 3:00 pm",
      rest: "10 hours",
      from: "9:40 am",
    },
    title: "{{worker}} needs a later start at {{site}}",
    body: "{{worker}} finished their last shift late, so they won't have had {{rest}} off before their shift at {{site}} on {{shift}}. If you can, start them at {{from}} or later.\n\nSee the booking: {{link}}",
  }),
  worker_removed: define({
    audience: "business",
    category: "bookings",
    label: "Worker taken off by our team",
    when: "Our team takes a booked worker off a shift.",
    values: {
      worker: "Priya P.",
      work: "Commercial cleaner",
      site: "Blacktown office tower",
      shifts: "Wed 4 Nov, 7:00 am to 3:00 pm",
    },
    title: "{{worker}} is off {{work}} at {{site}}",
    body: "Our team has taken {{worker}} off {{shifts}} at {{site}}. We've offered the shift to other workers who match.\n\nSee who's booked: {{link}}",
  }),
  possible_no_show: define({
    audience: "business",
    category: "on_the_day",
    label: "Not clocked in",
    when: "Someone booked hasn't clocked in after the start (a setting).",
    urgent: true,
    values: {
      worker: "Priya Patel",
      work: "Commercial cleaner",
      site: "Blacktown office tower",
    },
    title: "{{worker}} hasn't clocked in at {{site}}",
    body: "{{worker}} is booked for {{work}} at {{site}} but hasn't clocked in yet.\n\nIf they're there, confirm their arrival. If they haven't come, report a no-show: {{link}}",
  }),
  callout_unfilled: define({
    audience: "business",
    category: "bookings",
    label: "Call-out not filled yet",
    when: "A call-out's shift still needs someone after a while (a setting: 20 minutes to start), or 10 minutes before it starts if that's sooner (one posted later than that, at the next check).",
    urgent: true,
    values: {
      work: "Restoration technician",
      site: "Granville flood job",
      when: "Sat 31 Oct from 2:00 pm",
      needed: "1 worker",
      minutes: "20",
      reach: "12 workers",
    },
    title: "Your call-out isn't filled yet",
    body: "Your call-out for {{work}} at {{site}} ({{when}}) still needs {{needed}}, {{minutes}} minutes after it went to {{reach}}. It's still on offer, and our team is looking for someone too. See the job: {{link}}",
  }),
  callout_started_unfilled: define({
    audience: "business",
    category: "bookings",
    label: "Call-out started unfilled",
    when: "A call-out's shift started while it still needed someone (found within 15 minutes of the start, when it's checked instead of the message above).",
    urgent: true,
    values: {
      work: "Restoration technician",
      site: "Granville flood job",
      when: "Sat 31 Oct from 2:00 pm",
      needed: "1 worker",
    },
    title: "Your call-out started without everyone",
    body: "Your call-out for {{work}} at {{site}} ({{when}}) has started and still needs {{needed}}. Workers can't accept it once it has started, so our team will be in touch. See the job: {{link}}",
  }),
  timesheets_ready: define({
    audience: "business",
    category: "timesheets",
    label: "Hours to approve",
    when: "Workers' hours are ready (to whoever posted the job, or the owners once they've left).",
    values: {
      summary: "Priya Patel at Blacktown office tower",
      hours:
        "- Priya Patel, Wed 4 Nov at Blacktown office tower: 7:00 am to 3:00 pm",
      deadline: "06/11/2026, 3:00 pm",
    },
    title: "Hours to approve: {{summary}}",
    body: "These hours are ready for you to approve:\n\n{{hours}}\n\nApprove or change them by {{deadline}}, or they'll be approved as they are. If something's wrong, query them and our team will look into it: {{link}}",
  }),
  timesheets_auto_approved: define({
    audience: "business",
    category: "timesheets",
    label: "Hours approved automatically",
    when: "Nobody approved or queried hours in time.",
    values: {
      summary: "Priya Patel's hours",
      window: "48",
      hours:
        "- Priya Patel, Wed 4 Nov at Blacktown office tower: 7:00 am to 3:00 pm",
    },
    title: "Approved automatically: {{summary}}",
    body: "Nobody approved or queried these hours within {{window}} hours, so they've been approved as they were:\n\n{{hours}}\n\nThey'll be on your next invoice. If something's wrong, contact us. See your timesheets: {{link}}",
  }),
  worker_queried_hours: define({
    audience: "business",
    category: "timesheets",
    label: "Worker queried their hours",
    when: "A worker queries approved hours.",
    values: {
      worker: "Priya Patel",
      day: "Wed 4 Nov",
      site: "Blacktown office tower",
      hours: "7:00 am to 2:30 pm",
      note: "I stayed until 3:00 to finish the floors.",
    },
    title: "{{worker}} has queried their hours at {{site}}",
    body: '{{worker}} has queried the hours approved for {{day}} at {{site}} ({{hours}}):\n\n"{{note}}"\n\nOur team will look into it and let you both know. Add your side: {{link}}',
  }),
  query_settled_business: define({
    audience: "business",
    category: "timesheets",
    label: "Query settled (to the business)",
    when: "Our team settles a query about hours.",
    values: {
      worker: "Priya Patel",
      day: "Wed 4 Nov",
      site: "Blacktown office tower",
      outcome: "the hours are 7:00 am to 2:30 pm",
      resolution: "The supervisor confirmed she left at 2:30.",
    },
    title: "Query settled: {{worker}}'s hours at {{site}}",
    body: "We've settled the query about {{worker}}'s hours for {{day}} at {{site}}: {{outcome}}.\n\n{{resolution}}\n\nSee the timesheet: {{link}}",
  }),
  business_approved: define({
    audience: "business",
    category: "account",
    label: "Business approved",
    when: "Our team approves a business (to its owners).",
    values: {
      business: "Westside Cleaning",
      next: "You can post work now: https://example.com/business/post\n\nWe invoice weekly. Invoices are due 14 days after issue.",
    },
    title: "{{business}} is approved on {{brand}}",
    body: "Good news: {{business}} is approved on {{brand}}.\n\n{{next}}\n\n{{contact}}",
  }),
  launch_open_business: define({
    audience: "business",
    category: "account",
    label: "We're open (businesses)",
    when: "An admin emails everyone that we're open for shifts, once each (owner, 20/11/2026).",
    values: {},
    title: "{{brand}} is open for shifts",
    body: "Good news: {{brand}} is now open for shifts. Once your business is approved, you can post work straight away, including any shifts you've already set up: {{link}}\n\n{{contact}}",
  }),
  business_off_hold: define({
    audience: "business",
    category: "account",
    label: "Business no longer on hold",
    when: "Our team takes a business off hold.",
    values: {
      business: "Westside Cleaning",
      next: "You can post work now: https://example.com/business/post\n\nWe invoice weekly. Invoices are due 14 days after issue.",
    },
    title: "{{business}} is no longer on hold",
    body: "Your {{brand}} account is no longer on hold.\n\n{{next}}\n\n{{contact}}",
  }),
  business_declined: define({
    audience: "business",
    category: "account",
    label: "Business not approved",
    when: "Our team declines a business that applied.",
    values: {
      business: "Westside Cleaning",
      reason: "We need your public liability insurance details.",
    },
    title: "We can't approve {{business}} yet",
    body: "We've looked at {{business}}'s application and can't approve it yet.\n\n{{reason}}\n\n{{contact}}",
  }),
  business_on_hold: define({
    audience: "business",
    category: "account",
    label: "Business on hold",
    when: "Our team puts a business on hold, or its ABN is cancelled.",
    values: {
      business: "Westside Cleaning",
      reason: "Some invoices are overdue. Contact us to sort out payment.",
    },
    title: "{{business}} is on hold on {{brand}}",
    body: "We've put {{business}}'s {{brand}} account on hold. You can't post new work while it's on hold.\n\n{{reason}}\n\n{{contact}}",
  }),
  business_terms_set: define({
    audience: "business",
    category: "account",
    label: "Account terms set up",
    when: "Our team sets up a business's account terms.",
    values: { business: "Westside Cleaning", terms: "14" },
    title: "{{business}} can now post work on {{brand}}",
    body: "Your account terms are set up, so you can post work now: {{link}}\n\nWe invoice weekly. Invoices are due {{terms}} days after issue.\n\n{{contact}}",
  }),
  team_invite: define({
    audience: "business",
    category: "account",
    label: "Team invitation",
    when: "An owner invites someone to their business (sent to the email they entered).",
    values: {
      inviter: "Sofia Rossi",
      business: "Westside Cleaning",
      role: "a manager",
      email: "sam@example.com",
    },
    title: "{{inviter}} invited you to {{business}} on {{brand}}",
    body: "{{inviter}} has invited you to join {{business}} on {{brand}} as {{role}}.\n\nSign in with this email address ({{email}}) to accept: {{link}}",
  }),
  invoice: define({
    audience: "business",
    category: "account",
    label: "Invoice",
    when: "The weekly run raises an invoice (to the accounts email, with the PDF).",
    values: {
      greeting: "Hi Mark Davies,",
      number: "INV-1001",
      period_end: "25/10/2026",
      total: "$429.39",
      gst: "$39.04",
      due: "12/11/2026",
      account_name: "Shifta Labour Hire",
      bsb: "062-000",
      account_number: "12345678",
      questions: "Questions about it? Contact us at accounts@example.com.",
    },
    title: "Tax invoice {{number}} from {{brand}}",
    body: "{{greeting}}\n\nYour invoice {{number}} for work up to {{period_end}} is attached.\n\nAmount due: {{total}} (including GST of {{gst}}), by {{due}}.\n\nPlease pay by bank transfer to:\nAccount name: {{account_name}}\nBSB: {{bsb}}\nAccount number: {{account_number}}\nReference: {{number}}\n\nYou can see each line of it at {{link}}\n\n{{questions}}\n\n{{brand}}",
  }),
  credit_note: define({
    audience: "business",
    category: "account",
    label: "Credit note",
    when: "Our team issues a credit note against an invoice (to the accounts email, with the PDF).",
    values: {
      greeting: "Hi Mark Davies,",
      number: "CN-1001",
      invoice: "INV-1001",
      total: "$110.00",
      gst: "$10.00",
      reason: "An hour was charged twice.",
      outcome: "There's $319.39 still to pay on invoice INV-1001.",
      questions: "Questions about it? Contact us at accounts@example.com.",
    },
    title: "Credit note {{number}} from {{brand}}",
    body: "{{greeting}}\n\nWe've credited {{total}} (including GST of {{gst}}) against invoice {{invoice}}. The reason: {{reason}}\n\n{{outcome}} The credit note is attached, and you can see the invoice at {{link}}\n\n{{questions}}\n\n{{brand}}",
  }),
  invoice_overdue: define({
    audience: "business",
    category: "account",
    label: "Invoice overdue",
    when: "An invoice is still unpaid after its due date (to the accounts email, with the PDF): the day after, then as often as Settings says, up to 4 times.",
    values: {
      greeting: "Hi Mark Davies,",
      number: "INV-1001",
      period_end: "25/10/2026",
      total: "$429.39",
      gst: "$39.04",
      due: "12/11/2026",
      account_name: "Shifta Labour Hire",
      bsb: "062-000",
      account_number: "12345678",
      questions: "Questions about it? Contact us at accounts@example.com.",
    },
    title: "Reminder: invoice {{number}} is overdue",
    body: "{{greeting}}\n\nOur invoice {{number}} was due on {{due}}, and we haven't received the {{total}} owing yet. If you've paid it in the last few days, thank you, and please ignore this.\n\nPlease pay by bank transfer to:\nAccount name: {{account_name}}\nBSB: {{bsb}}\nAccount number: {{account_number}}\nReference: {{number}}\n\nThe invoice is attached, and you can see it at {{link}}\n\n{{questions}}\n\n{{brand}}",
  }),

  // Our team
  safety_report: define({
    audience: "admin",
    category: "safety",
    label: "Safety report",
    when: "A worker reports a safety issue (to every admin).",
    urgent: true,
    values: {
      worker: "Priya Patel",
      work: "Commercial cleaner",
      site: "Blacktown office tower",
      business: "Westside Cleaning",
      description: "The fire exit on level 3 is blocked.",
    },
    title: "Safety issue at {{site}} ({{business}})",
    body: "{{worker}} reported a safety issue on {{work}} at {{site}}:\n\n{{description}}\n\nIt's flagged for admins in the app.",
  }),
  admin_pay_run_ready: define({
    audience: "admin",
    category: "checks",
    label: "Pay run to check",
    when: "The run day, when last week's pay run waits for an admin to check and issue it.",
    values: {
      week: "Mon 3 Nov to Sun 9 Nov",
      invoices: "3",
      total: "$4,520.40",
    },
    title: "Pay run to check: {{week}}",
    body: "The week of {{week}} is ready: {{invoices}} invoices, {{total}} with GST. Check them and issue the invoices and payroll file in Pay runs. {{link}}",
  }),
  admin_pay_held: define({
    audience: "admin",
    category: "checks",
    label: "Pay held up",
    when: "The run day, when hours from the week or before can't be paid yet: they're queried, or wait for the hours of another of the same worker's shifts.",
    values: {
      week: "Mon 3 Nov to Sun 9 Nov",
      timesheets: "2 timesheets",
    },
    title: "Pay held up: {{timesheets}} can't be paid yet",
    body: "{{timesheets}} from the week of {{week}} or before can't be paid yet: they're queried, or they wait for the hours of another of the same worker's shifts (booked earlier that week, or up to two days before), which decide what's overtime or whether they had the rest between shifts. Pay runs lists those waiting. Settle the queried hours in Queues, then pay them in Pay runs: with the week's run, or in a catch-up once it's been run. {{link}}",
  }),
  admin_pay_catch_up: define({
    audience: "admin",
    category: "checks",
    label: "Catch-up pay to issue",
    when: "The run day, when last week was run early and hours from it have become payable since: they're paid in a catch-up run.",
    values: {
      week: "Mon 3 Nov to Sun 9 Nov",
      invoices: "1",
      total: "$320.40",
      payday: "12/11/2026",
    },
    title: "Catch-up pay to issue: {{week}}",
    body: "Hours from the week of {{week}} have become payable since it was run: {{invoices}} invoices, {{total}} with GST. Pay them by {{payday}}: check them and issue the catch-up invoices and payroll file in Pay runs. {{link}}",
  }),
  admin_business_submitted: define({
    audience: "admin",
    category: "checks",
    label: "Business waiting for approval",
    when: "A business finishes signing up (to every admin).",
    values: {
      business: "Harbour Restoration",
      abn: "51 824 753 556",
      owner: "Jordan Lee",
    },
    title: "New business to approve: {{business}}",
    body: "{{owner}} has signed up {{business}} (ABN {{abn}}). They can set up their first shift while they wait. Check and approve them: {{link}}",
  }),
  admin_callout_unfilled: define({
    audience: "admin",
    category: "bookings",
    label: "Call-out not filled",
    when: "A call-out's shift still needs someone after a while, or 10 minutes before it starts if that's sooner (one posted later than that, at the next check; to every admin).",
    urgent: true,
    values: {
      business: "Harbour Restoration",
      work: "Restoration technician",
      site: "Granville flood job",
      when: "Sat 31 Oct from 2:00 pm",
      needed: "1 worker",
      minutes: "20",
      reach: "12 workers",
    },
    title: "Call-out not filled: {{business}}",
    body: "{{business}}'s call-out for {{work}} at {{site}} ({{when}}) still needs {{needed}} after {{minutes}} minutes. It went to {{reach}}. If you can, ring around: {{link}}",
  }),
  admin_callout_started_unfilled: define({
    audience: "admin",
    category: "bookings",
    label: "Call-out started unfilled",
    when: "A call-out's shift started while it still needed someone (found within 15 minutes of the start, when it's checked instead of the message above; to every admin).",
    urgent: true,
    values: {
      business: "Harbour Restoration",
      work: "Restoration technician",
      site: "Granville flood job",
      when: "Sat 31 Oct from 2:00 pm",
      needed: "1 worker",
    },
    title: "Call-out started unfilled: {{business}}",
    body: "{{business}}'s call-out for {{work}} at {{site}} ({{when}}) has started and still needs {{needed}}. Workers can't accept it now, and the business has been told our team will be in touch. Call them: {{link}}",
  }),
  admin_booking_at_risk: define({
    audience: "admin",
    category: "checks",
    label: "Booking no longer passes the rules",
    when: "A booked shift won't pass the rules on the day, say because a ticket it needs expires first (to every admin).",
    urgent: true,
    values: {
      worker: "Priya Patel",
      work: "Commercial cleaner",
      business: "Westside Cleaning",
      when: "on Wed 4 Nov from 7:00 am",
      problem: "a ticket the job needs expires before then",
    },
    title: "Booking at risk: {{worker}} for {{business}}",
    body: "{{worker}} is booked for {{work}} with {{business}} {{when}}, but {{problem}}.\n\nDecide in the queues whether the booking can go ahead. If you take them off the shift, we tell the business: {{link}}",
  }),
  admin_work_limit: define({
    audience: "admin",
    category: "checks",
    label: "Visa work limit",
    when: "A worker whose visa limits their hours is booked (to every admin).",
    values: {
      worker: "Kenji Tanaka",
      work: "Restoration technician",
      business: "Harbour Restoration",
      when: "Wed 4 Nov, 7:00 am – 3:00 pm",
    },
    title: "Visa work limit: {{worker}} booked with {{business}}",
    body: "{{worker}} is booked for {{work}} with {{business}}: {{when}}. Their visa limits their hours, so check this keeps them within it and record what you found: {{link}}",
  }),
  admin_short_rest: define({
    audience: "admin",
    category: "checks",
    label: "Short rest between shifts",
    when: "Approved hours leave a worker less than the rest between shifts, say because a shift ran late (to every admin).",
    values: {
      worker: "Ben Carter",
      off: "8.5 hours",
      rest: "10 hours",
      earlier:
        "Restoration technician with Harbour Restoration, Wed 4 Nov, 2:00 pm – 11:30 pm",
      later:
        "General labourer with Westside Cleaning, Thu 5 Nov, 8:00 am – 4:00 pm",
      paid: "The later shift is paid at least $64.89 an hour, the short rest rate, for the whole shift: Shifta covers the difference, and the business is charged as usual.",
    },
    title: "Short rest: {{worker}} had {{off}} off between shifts",
    body: "{{worker}} had {{off}} off between {{earlier}} and {{later}}: less than the {{rest}} between shifts. {{paid}} Check it, and record anything you did: {{link}}",
  }),
  admin_underpaid: define({
    audience: "admin",
    category: "checks",
    label: "Paid hours now owed more",
    when: "Hours changed after a worker's shift was paid, so they're owed more for it (to every admin).",
    values: {
      worker: "Ben Carter",
      shift:
        "General labourer with Westside Cleaning, Thu 5 Nov, 8:00 am – 4:00 pm",
      owed: "$70.12",
    },
    title: "Back pay: {{worker}}'s shift paid {{owed}} too little",
    body: "Hours changed after {{worker}}'s shift was paid ({{shift}}), so it should have paid them {{owed}} more than the pay run did. Pay what hasn't been paid of it yet as back pay in the next pay, as \"Fixing an underpayment\" in the going-live guide says, and record what you did: {{link}}",
  }),
  vevo_recheck_due: define({
    audience: "admin",
    category: "checks",
    label: "VEVO re-check due",
    when: "A worker's right to work is due for a VEVO re-check (to every admin).",
    values: { worker: "Priya Patel", date: "04/11/2026" },
    title: "VEVO re-check due: {{worker}}",
    body: "{{worker}}'s right to work is due for a VEVO re-check by {{date}}. Check it in ImmiAccount and record the result: {{link}}",
  }),
} as const;

export type TemplateKey = keyof typeof TEMPLATES;

/** The values a template needs, by name. */
export type TemplateValues<K extends TemplateKey> = {
  [V in keyof (typeof TEMPLATES)[K]["values"]]: string;
};

export const templateKeys = Object.keys(TEMPLATES) as TemplateKey[];
