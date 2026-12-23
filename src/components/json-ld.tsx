/**
 * Facts about a page for search engines (schema.org), which must match what
 * people can read on the site. No "<" gets through, so nothing in it can
 * close the script early.
 */
export function JsonLd({ data }: { data: object }) {
  return (
    <script
      type="application/ld+json"
      dangerouslySetInnerHTML={{
        __html: JSON.stringify(data).replace(/</g, "\\u003c"),
      }}
    />
  );
}
