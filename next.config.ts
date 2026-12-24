import type { NextConfig } from "next";
import { PHASE_PRODUCTION_BUILD } from "next/constants";

import { isLiveBuild, liveSetupProblems } from "./src/lib/live-setup";

const nextConfig: NextConfig = {
  // Cache Components is off on purpose: almost every page is per-user and
  // holds personal data, so we render on each request (see PROGRESS.md).
  poweredByHeader: false,
  // The dev-only badge covers buttons at the bottom of phone-sized screens
  // in local browser tests. Build and runtime errors still show.
  devIndicators: false,
  async redirects() {
    return [
      // The industry pages came off the website (owner, 24/12/2026): the
      // home page's boxes say who people can book. Old links still work, and
      // it isn't permanent, so the pages can come back.
      {
        source: "/industries/:path*",
        destination: "/#labour",
        permanent: false,
      },
    ];
  },
  async headers() {
    return [
      // Every page: no other site can show ours in a frame (no page of
      // ours is framed), browsers don't guess file types, other sites see
      // only our address, and only our own pages may use the camera or the
      // phone's location (clock-in), never the microphone.
      {
        source: "/:path*",
        headers: [
          { key: "X-Frame-Options", value: "DENY" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          {
            key: "Permissions-Policy",
            value: "camera=(self), microphone=(), geolocation=(self)",
          },
        ],
      },
      // The service worker (public/sw.js) is always fetched fresh.
      {
        source: "/sw.js",
        headers: [
          {
            key: "Content-Type",
            value: "application/javascript; charset=utf-8",
          },
          {
            key: "Cache-Control",
            value: "no-cache, no-store, must-revalidate",
          },
          {
            key: "Content-Security-Policy",
            value: "default-src 'self'; script-src 'self'",
          },
        ],
      },
    ];
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

/**
 * The live site won't build with anything pretend or missing (owner,
 * 03/11/2026), so a deployment that isn't set up fails and the last good
 * one stays up. The demo, previews and local builds aren't checked.
 */
export default function config(phase: string): NextConfig {
  if (phase === PHASE_PRODUCTION_BUILD && isLiveBuild(process.env)) {
    const problems = liveSetupProblems(process.env);
    if (problems.length > 0) {
      throw new Error(
        `The live site isn't set up yet. Set these in Vercel: ${problems.join("; ")}. See .env.example.`,
      );
    }
  }
  return nextConfig;
}
