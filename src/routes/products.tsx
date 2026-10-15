import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowUpRight } from "lucide-react";
import { PageHeader, SiteLayout } from "@/components/site/SiteLayout";
import { pad, productCategories } from "@/lib/site-data";

export const Route = createFileRoute("/products")({
  head: () => ({
    meta: [
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
      { title: "4x4 Accessories & Automotive Lighting | Product Range | Al Doha" },
      {
        name: "description",
        content:
          "Automotive lighting, 4x4 exterior upgrades, body kits, interior and decorative accessories, plus electronics and comfort systems — trade-ready supply from Dubai.",
      },
      { property: "og:title", content: "Product Range | Al Doha General Trading" },
      {
        property: "og:description",
        content: "Lighting, 4x4 upgrades, interior accessories and electronics, supplied from Dubai.",
      },
    ],
  }),
  component: Products,
});

function Products() {
  return (
    <SiteLayout>
      <PageHeader eyebrow="Products / 02" title="Accessorise every drive.">
        From automotive lighting to 4x4 exterior upgrades, interior trim and electronics — a
        trade-ready range for SUVs, off-road vehicles, pickups and passenger cars.
      </PageHeader>
      <section className="container-site py-20">
        <div className="space-y-px border border-border bg-border">
          {productCategories.map((cat, i) => (
            <article key={cat.title} className="bg-background p-8 md:p-10">
              <div className="flex flex-wrap items-baseline gap-4">
                <span className="index-num text-lg">{pad(i + 1)}</span>
                <h3 className="text-3xl font-semibold text-navy md:text-4xl">{cat.title}</h3>
              </div>
              <p className="mt-2 text-muted-foreground">{cat.blurb}</p>
              <ul className="mt-6 grid gap-x-8 gap-y-2 sm:grid-cols-2 lg:grid-cols-3">
                {cat.items.map((item) => (
                  <li key={item} className="flex items-center gap-3 text-sm">
                    <span className="h-1 w-1 flex-none bg-primary" /> {item}
                  </li>
                ))}
              </ul>
            </article>
          ))}
        </div>
        <p className="mt-8 text-xs uppercase tracking-[0.12em] text-muted-foreground">
          Fitment note: availability and compatibility depend on the exact vehicle model, model
          year, trim and product specification. Please confirm fitment before ordering.
        </p>
      </section>
      <section className="bg-navy py-20 text-navy-foreground">
        <div className="container-site flex flex-wrap items-center justify-between gap-6">
          <div>
            <p className="eyebrow">Need a specific fit?</p>
            <h2 className="mt-3 text-5xl font-semibold md:text-6xl">
              Tell us the make, model and accessory.
            </h2>
          </div>
          <Link to="/contact" className="btn-brand">
            Make an enquiry <ArrowUpRight size={14} />
          </Link>
        </div>
      </section>
    </SiteLayout>
  );
}
