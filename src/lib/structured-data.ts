import { brand } from "@/config/brand";
import { industryPage } from "@/config/industry-pages";

/**
 * What we tell search engines about the site (schema.org, as Google
 * documents it): the site's name, the company, and each industry's service.
 * Everything here is on the site for people to read too. We're an
 * Organization rather than an EmploymentAgency until there's a public
 * address, which Google asks for.
 */
const url = (path: string) => new URL(path, brand.website).href;
const ORGANISATION = { "@id": url("/#organization") };
const AREA = { "@type": "City", name: brand.area };

/** The home page: the site's name in search results, and the company. */
export function siteFacts({ restoration }: { restoration: boolean }) {
  return [
    {
      "@context": "https://schema.org",
      "@type": "WebSite",
      "@id": url("/#website"),
      name: brand.name,
      alternateName: new URL(brand.website).hostname.replace(/^www\./, ""),
      url: url("/"),
      inLanguage: "en-AU",
      publisher: ORGANISATION,
    },
    {
      "@context": "https://schema.org",
      "@type": "Organization",
      ...ORGANISATION,
      name: brand.name,
      legalName: brand.legalName,
      url: url("/"),
      logo: url("/icons/icon-512.png"),
      // It names restoration, so it's left out while the home page is without it.
      ...(restoration && { description: brand.description }),
      email: brand.supportEmail,
      // 0151 is the international code for an ABN.
      iso6523Code: `0151:${brand.abn.replaceAll(" ", "")}`,
      areaServed: AREA,
    },
  ];
}

/** An industry's page: where it sits on the site, and what we supply. */
export function industryFacts(industry: {
  code: string;
  slug: string;
  name: string;
  summary: string;
}) {
  const page = industryPage(industry);
  const address = url(`/industries/${industry.slug}`);
  return [
    {
      "@context": "https://schema.org",
      "@type": "BreadcrumbList",
      itemListElement: [
        { name: "Home", item: url("/") },
        { name: "Industries", item: url("/industries") },
        { name: page.link },
      ].map((step, index) => ({
        "@type": "ListItem",
        position: index + 1,
        ...step,
      })),
    },
    {
      "@context": "https://schema.org",
      "@type": "Service",
      "@id": `${address}#service`,
      name: page.heading,
      serviceType: "Labour hire",
      url: address,
      description: page.what,
      provider: {
        "@type": "Organization",
        ...ORGANISATION,
        name: brand.name,
        url: url("/"),
      },
      areaServed: AREA,
    },
  ];
}
