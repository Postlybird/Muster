import type { MetadataRoute } from "next";

import { brand } from "@/config/brand";
import { listIndustries } from "@/server/industries";

/** The public pages, for search engines, at the live site's address. */
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const industries = await listIndustries();
  return [
    "/",
    ...industries.map((industry) => `/industries/${industry.slug}`),
    "/industries",
    "/register/business",
    "/register/worker",
    "/faq",
    "/contact",
    "/privacy",
    "/terms",
  ].map((path) => ({ url: new URL(path, brand.website).href }));
}
