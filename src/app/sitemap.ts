import type { MetadataRoute } from "next";

import { brand } from "@/config/brand";

/** The public pages, for search engines, at the live site's address. */
export default function sitemap(): MetadataRoute.Sitemap {
  return [
    "/",
    "/register/business",
    "/register/worker",
    "/faq",
    "/contact",
    "/privacy",
    "/terms",
  ].map((path) => ({ url: new URL(path, brand.website).href }));
}
