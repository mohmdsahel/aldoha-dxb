import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowUpRight } from "lucide-react";
import { PageHeader, SiteLayout } from "@/components/site/SiteLayout";
import { pad, vehicleMakes } from "@/lib/site-data";

export const Route = createFileRoute("/brands")({
  head: () => ({
    meta: [
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
      { title: "Vehicle Applications | Toyota Land Cruiser, Nissan Patrol & More | Al Doha" },
      {
        name: "description",
        content:
          "4x4 accessories and styling organised around popular makes and model families: Toyota, Nissan, Mitsubishi, GMC and leading Chinese brands.",
      },
      { property: "og:title", content: "Vehicle Applications | Al Doha General Trading" },
      {
        property: "og:description",
        content: "Vehicle-specific accessory categories for SUVs, 4x4s, pickups and passenger cars.",
      },
    ],
  }),
  component: Brands,
});

function Brands() {
  return (
    <SiteLayout>
      <PageHeader eyebrow="Vehicle applications / 03" title="Built around your vehicle.">
        Our catalogue is organized around popular vehicle makes and model families — SUVs, 4x4
        vehicles, pickups and passenger cars.
      </PageHeader>
      <section className="container-site py-20">
        <div className="grid gap-px border border-border bg-border sm:grid-cols-2 lg:grid-cols-3">
          {vehicleMakes.map((v, i) => (
            <div key={v.make} className="bg-background p-8">
              <span className="index-num text-lg">{pad(i + 1)}</span>
              <h2 className="mt-3 text-4xl font-semibold text-navy">{v.make}</h2>
              <ul className="mt-4 space-y-1.5 text-sm text-muted-foreground">
                {v.models.map((m) => (
                  <li key={m} className="flex items-center gap-3">
                    <span className="h-1 w-1 flex-none bg-primary" /> {m}
                  </li>
                ))}
              </ul>
            </div>
          ))}
          <div className="flex flex-col justify-between bg-background p-8">
            <p className="mt-3 text-sm text-muted-foreground">
              Availability and fitment vary by model year, trim and specification. Confirm fitment
              with our team before ordering.
            </p>
            <Link to="/contact" className="btn-brand mt-8 self-start">
              Check fitment <ArrowUpRight size={14} />
            </Link>
          </div>
        </div>
      </section>
    </SiteLayout>
  );
}
