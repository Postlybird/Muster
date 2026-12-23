/**
 * Brand settings. Change `name` here and it changes everywhere in the app.
 */
export const brand = {
  name: "Shifta",
  /** The slogan (owner's choice, 31/10/2026). */
  tagline: "Work, sorted.",
  /** What we do, in a line. */
  strapline:
    "Connecting great businesses with great people, one shift at a time.",
  /** Where we take work for now: Sydney (owner's choice, 31/10/2026). */
  area: "Sydney",
  /** Who we are, for search engines and the phone's app list. */
  description:
    "Sydney labour hire company specialising in emergency response and restoration labour. We employ every worker and run the payroll.",
  /**
   * Our one email address (owner, 15/12/2026): the website, the apps and the
   * documents give it, and replies to our emails go to it.
   */
  supportEmail: "hello@shifta.com.au",
  /**
   * The company behind the brand (owner, 15/11/2026), named with its ACN in
   * the agreements, the legal pages and the footer. Its ABN (active from
   * 15/11/2026) is the live site's starting value for "Our details on
   * invoices".
   */
  legalName: "Shifta Pty Ltd",
  acn: "704 151 360",
  abn: "93 704 151 360",
  /** The live website, which the phone apps open (docs/apps.md). */
  website: "https://www.shifta.com.au",
  /** The phone apps' ID in both stores. It can't change once published. */
  appId: "au.com.shifta.app",
  /** Shown only once we have a number to give out. */
  supportPhone: null as string | null,
  /** Hex colours. Each pair has been checked for WCAG 2.1 AA contrast. */
  colours: {
    /** A friendly mid blue; the accent is a soft hi-vis orange. */
    primary: "#1d68cf",
    primaryForeground: "#ffffff",
    accent: "#f4a340",
    accentForeground: "#172033",
  },
} as const;

export type Brand = typeof brand;

/** "Shifta Pty Ltd (ACN 704 151 360)": who we are, in documents. */
export function legalEntity(): string {
  return `${brand.legalName} (ACN ${brand.acn})`;
}

/** "Questions? Email … or call …", leaving out the phone until there is one. */
export function contactLine(): string {
  return brand.supportPhone
    ? `Questions? Email ${brand.supportEmail} or call ${brand.supportPhone}.`
    : `Questions? Email ${brand.supportEmail}.`;
}
