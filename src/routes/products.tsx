import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowUpRight } from "lucide-react";
import { PageHeader, SiteLayout } from "@/components/site/SiteLayout";
import { pad, products } from "@/lib/site-data";

export const Route = createFileRoute("/products")({
  head: () => ({
    meta: [
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
      { title: "Auto Parts Range | Engine Blocks, Gearboxes, Body Kits | Al Doha" },
      {
        name: "description",
        content:
          "Engine blocks, transmissions, bumpers, 4x4 body kits, headlights, electrical modules, brakes and more. Genuine, aftermarket and reconditioned.",
      },
      { property: "og:title", content: "Auto Parts Range | Al Doha General Trading" },
      {
        property: "og:description",
        content: "Parts for every move: genuine, aftermarket and reconditioned solutions.",
      },
    ],
  }),
  component: Products,
});

function Products() {
  return (
    <SiteLayout>
      <PageHeader eyebrow="Products / 02" title="Parts for every move.">
        From engine internals to exterior upgrades, we supply genuine, aftermarket and
        reconditioned solutions.
      </PageHeader>
      <section className="container-site py-20">
        <div className="grid gap-px border border-border bg-border md:grid-cols-2 lg:grid-cols-3">
          {products.map((p, i) => (
            <article key={p} className="flex flex-col bg-background p-8">
              <span className="index-num text-lg">{pad(i + 1)}</span>
              <h3 className="mt-4 text-3xl font-semibold text-navy">{p}</h3>
              <p className="mt-3 flex-1 text-muted-foreground">
                Trade-ready options for popular UAE vehicle applications.
              </p>
              <Link to="/contact" className="btn-ghost mt-6 text-primary">
                Enquire about this <ArrowUpRight size={14} />
              </Link>
            </article>
          ))}
        </div>
      </section>
      <section className="bg-navy py-20 text-navy-foreground">
        <div className="container-site flex flex-wrap items-center justify-between gap-6">
          <div>
            <p className="eyebrow">Need a specific fit?</p>
            <h2 className="mt-3 text-5xl font-semibold md:text-6xl">
              Tell us the make, model and part.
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
