import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import { Suspense, type CSSProperties } from "react";

import { NavigationProgress } from "@/components/layout/navigation-progress";
import { SiteBanner } from "@/components/layout/site-banner";
import { NativeBridge } from "@/components/native/native-bridge";
import { isDemoMode } from "@/lib/env";
import { cn } from "@/lib/utils";
import { Toaster } from "@/components/ui/sonner";
import { brand } from "@/config/brand";
import { launchNotice } from "@/server/launch";

import "./globals.css";

/**
 * Figtree, the site's font, from the @fontsource-variable/figtree package, so
 * builds need no network. It loads ahead of the page, with a fallback of the
 * same width, so words don't move as it arrives. Letters outside everyday
 * English, as in some names, are in a second file that loads only when a page
 * has them.
 */
const figtree = localFont({
  src: "../../node_modules/@fontsource-variable/figtree/files/figtree-latin-wght-normal.woff2",
  weight: "300 900",
  variable: "--font-figtree",
});
const figtreeExtended = localFont({
  src: "../../node_modules/@fontsource-variable/figtree/files/figtree-latin-ext-wght-normal.woff2",
  weight: "300 900",
  variable: "--font-figtree-extended",
  preload: false,
  adjustFontFallback: false,
  declarations: [
    {
      prop: "unicode-range",
      value:
        "U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+0304,U+0308,U+0329,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C0,U+2113,U+2C60-2C7F,U+A720-A7FF",
    },
  ],
});

/**
 * What every page tells browsers and search engines. A page's own `robots` or
 * `openGraph` replaces these whole, so leave both out, apart from
 * `robots: { index: false }` on a page that must never be listed.
 */
export const metadata: Metadata = {
  metadataBase: new URL(brand.website),
  title: {
    default: `${brand.name} | Labour hire in ${brand.area}`,
    template: `%s | ${brand.name}`,
  },
  description: brand.description,
  applicationName: brand.name,
  openGraph: {
    siteName: brand.name,
    locale: "en_AU",
    type: "website",
    ...(isDemoMode() ? {} : { url: "./" }),
  },
  ...(isDemoMode()
    ? // The demo stays out of search results until launch (owner, 01/11/2026).
      { robots: { index: false, follow: false } }
    : {
        // Each page names its own address, so a copy with extra letters on
        // the end (from an ad, say) counts as the same page.
        alternates: { canonical: "./" },
        robots: { "max-image-preview": "large" },
      }),
};

export const viewport: Viewport = {
  themeColor: brand.colours.primary,
  width: "device-width",
  initialScale: 1,
};

const brandVariables = {
  "--brand-primary": brand.colours.primary,
  "--brand-primary-foreground": brand.colours.primaryForeground,
  "--brand-accent": brand.colours.accent,
  "--brand-accent-foreground": brand.colours.accentForeground,
} as CSSProperties;

export default async function RootLayout({ children }: LayoutProps<"/">) {
  // When shifts start, while the launch notice is on (owner, 20/11/2026).
  const launchWhen = await launchNotice();
  return (
    <html
      lang="en-AU"
      className={`${figtree.variable} ${figtreeExtended.variable} h-full`}
      style={brandVariables}
    >
      <body
        className={cn(
          "flex min-h-full flex-col font-sans",
          (isDemoMode() || launchWhen !== null) && "[--banner-h:1.75rem]",
        )}
      >
        {/* Reads the page address, so it waits for it on static pages. */}
        <Suspense fallback={null}>
          <NavigationProgress />
        </Suspense>
        <SiteBanner launchWhen={launchWhen} />
        {children}
        <Toaster />
        <NativeBridge />
      </body>
    </html>
  );
}
