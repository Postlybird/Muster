import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { ImageResponse } from "next/og";

import { brand } from "@/config/brand";
import { wordmark } from "@/config/logo";

/** The picture shown when someone shares a link to the site. */
export const alt = `${brand.name}: labour hire in ${brand.area}. You get the crew. We do the payroll.`;
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

const read = (path: string) => readFile(join(process.cwd(), "src", path));

// Figtree, the site's font, as static instances (the image renderer can't
// read variable or woff2 fonts). OFL-licensed: see fonts/OFL.txt. The crew
// is the home page's photo as a PNG, as it can't read WebP either.
const files = Promise.all([
  read("app/fonts/Figtree-Medium.ttf"),
  read("app/fonts/Figtree-ExtraBold.ttf"),
  read("images/crew-share.png"),
]);

/** The logo, as on the site: the wordmark (owner, 01/11/2026). */
const WORDMARK_HEIGHT = 72;
const [, , viewWidth, viewHeight] = wordmark.viewBox.split(" ").map(Number);
const wordmarkWidth = Math.round((WORDMARK_HEIGHT * viewWidth!) / viewHeight!);

/** The home page's first screen, small: the navy, the dot and the crew. */
export default async function OpenGraphImage() {
  const [medium, extraBold, crew] = await files;
  return new ImageResponse(
    <div
      style={{
        width: "100%",
        height: "100%",
        display: "flex",
        position: "relative",
        padding: 64,
        background: "#123a6e",
        color: "#ffffff",
        fontFamily: "Figtree",
      }}
    >
      <div
        style={{
          position: "absolute",
          top: 110,
          left: 640,
          width: 720,
          height: 720,
          borderRadius: 720,
          background: brand.colours.primary,
        }}
      />
      <img
        alt=""
        src={`data:image/png;base64,${crew.toString("base64")}`}
        width={630}
        height={380}
        style={{ position: "absolute", right: -24, bottom: 0 }}
      />
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
        }}
      >
        <svg
          width={wordmarkWidth}
          height={WORDMARK_HEIGHT}
          viewBox={wordmark.viewBox}
        >
          <path d={wordmark.letters} fill="#ffffff" />
          <circle
            cx={wordmark.dot.cx}
            cy={wordmark.dot.cy}
            r={wordmark.dot.r}
            fill={brand.colours.accent}
          />
        </svg>
        <div style={{ display: "flex", flexDirection: "column", gap: 28 }}>
          <div
            style={{
              display: "flex",
              flexDirection: "column",
              fontSize: 66,
              fontWeight: 800,
              lineHeight: 1.06,
              letterSpacing: -2,
            }}
          >
            <span style={{ color: brand.colours.accent }}>
              You get the crew.
            </span>
            <span>We do the payroll.</span>
          </div>
          <div style={{ width: 500, fontSize: 32, fontWeight: 500 }}>
            {`Labour hire in ${brand.area}, specialising in emergency response and restoration labour.`}
          </div>
        </div>
      </div>
    </div>,
    {
      ...size,
      fonts: [
        { name: "Figtree", data: medium, weight: 500, style: "normal" },
        { name: "Figtree", data: extraBold, weight: 800, style: "normal" },
      ],
    },
  );
}
