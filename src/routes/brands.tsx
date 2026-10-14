import { createFileRoute } from "@tanstack/react-router";
import { PageHeader, SiteLayout } from "@/components/site/SiteLayout";
import { brands, pad } from "@/lib/site-data";

export const Route = createFileRoute("/brands")({
  head: () => ({
    meta: [
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
      { title: "Vehicle Brands We Supply | Toyota, Nissan, BMW & More | Al Doha" },
      {
        name: "description",
        content:
          "Genuine, Tijari and reconditioned parts for Japanese, American, European, luxury and Chinese vehicle makes.",
      },
      { property: "og:title", content: "Brand Coverage | Al Doha General Trading" },
      {
        property: "og:description",
        content: "Coverage across the marques: Toyota to Rolls-Royce.",
      },
    ],
  }),
  component: Brands,
});

function Brands() {
  return (
    <SiteLayout>
      <PageHeader eyebrow="Brands / 03" title="Coverage across the marques.">
        We support a wide range of Japanese, American, European, luxury and Chinese vehicle makes.
      </PageHeader>
      <section className="container-site py-20">
        <div className="grid gap-px border border-border bg-border sm:grid-cols-2 lg:grid-cols-3">
          {brands.map((b, i) => (
            <div key={b} className="bg-background p-8">
              <span className="index-num text-lg">{pad(i + 1)}</span>
              <h2 className="mt-3 text-4xl font-semibold text-navy">{b}</h2>
              <p className="mt-3 text-xs font-semibold uppercase tracking-[0.15em] text-muted-foreground">
                Genuine · Tijari · Reconditioned
              </p>
            </div>
          ))}
        </div>
      </section>
    </SiteLayout>
  );
}
