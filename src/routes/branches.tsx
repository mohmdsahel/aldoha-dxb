import { createFileRoute } from "@tanstack/react-router";
import { MapPin } from "lucide-react";
import { PageHeader, SiteLayout } from "@/components/site/SiteLayout";
import { branches, pad, pageBanners } from "@/lib/site-data";

export const Route = createFileRoute("/branches")({
  head: () => ({
    meta: [
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
      { title: "Branches in Dubai & Sharjah | Al Doha General Trading" },
      {
        name: "description",
        content:
          "Trade counters in Deira, Ras Al Khor, Al Nahda and Souq Al Haraj, positioned across the UAE's key automotive markets.",
      },
      { property: "og:title", content: "Our Branches | Al Doha General Trading" },
      {
        property: "og:description",
        content: "Five trade counters across Dubai and Sharjah, close to your market.",
      },
    ],
  }),
  component: Branches,
});

function Branches() {
  return (
    <SiteLayout>
      <PageHeader
        eyebrow="Branches / 04"
        title="Close to your market."
        image={pageBanners.branches}
        imageAlt="Automotive shops in Deira, Dubai"
      >
        Our trade counters are positioned across the UAE's key automotive markets in Dubai and
        Sharjah.
      </PageHeader>
      <section className="container-site py-20">
        <div className="grid gap-px border border-border bg-border md:grid-cols-2">
          {branches.map((b, i) => (
            <article key={b.name} className="cell-hover bg-background p-8">
              <div className="flex items-center justify-between">
                <span className="index-num text-lg">{pad(i + 1)}</span>
                <MapPin size={18} className="text-primary" />
              </div>
              <h3 className="mt-4 text-3xl font-semibold text-navy">{b.name}</h3>
              <p className="mt-2 font-semibold">{b.place}</p>
              <p className="mt-2 text-muted-foreground">{b.detail}</p>
            </article>
          ))}
        </div>
      </section>
    </SiteLayout>
  );
}
