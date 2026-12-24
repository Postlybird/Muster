import { brand } from "@/config/brand";

/**
 * What we tell search engines about the site (schema.org, as Google
 * documents it): the site's name and the company. Everything here is on the
 * site for people to read too. We're an Organization rather than an
 * EmploymentAgency until there's a public address, which Google asks for.
 */
const url = (path: string) => new URL(path, brand.website).href;
const ORGANISATION = { "@id": url("/#organization") };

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
      areaServed: { "@type": "City", name: brand.area },
    },
  ];
}
