import type { MetadataRoute } from "next";

import { brand } from "@/config/brand";
import { isDemoMode } from "@/lib/env";

/**
 * Search engines see the public pages only, never the signed-in areas. While
 * the site is a demo, every page also asks not to be listed (the root
 * layout's metadata), so there's no sitemap to offer.
 */
export default function robots(): MetadataRoute.Robots {
  const rules: MetadataRoute.Robots["rules"] = {
    userAgent: "*",
    allow: "/",
    disallow: ["/admin", "/business", "/worker", "/dev", "/api", "/auth"],
  };
  if (isDemoMode()) return { rules };
  return { rules, sitemap: `${brand.website}/sitemap.xml` };
}
