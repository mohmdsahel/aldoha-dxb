import { createFileRoute } from "@tanstack/react-router";
import parts from "@/assets/parts.jpg";
import { PageHeader, SiteLayout } from "@/components/site/SiteLayout";

export const Route = createFileRoute("/about")({
  head: () => ({
    meta: [
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
      { title: "About Al Doha General Trading | Dubai Auto Parts Since 1994" },
      {
        name: "description",
        content:
          "Since 1994 Al Doha has imported, exported and distributed branded vehicle spare parts, 4x4 body kits and accessories from Deira, Dubai.",
      },
      { property: "og:title", content: "About Al Doha General Trading" },
      {
        property: "og:description",
        content: "Experience that earns trust: a practical partner for the UAE automotive trade.",
      },
    ],
  }),
  component: About,
});

const principles = [
  ["Trade-first thinking", "We speak the language of workshops, distributors and fleet teams."],
  ["Range with purpose", "A wide parts mix, organised around the makes and needs that matter."],
  ["Straight answers", "Clear availability, practical alternatives and responsive support."],
];

function About() {
  return (
    <SiteLayout>
      <PageHeader eyebrow="About Al Doha / 01" title="Experience that earns trust.">
        Since 1994, we have served the UAE automotive trade with a clear focus on quality,
        availability and response.
      </PageHeader>
      <section className="container-site grid items-center gap-14 py-20 md:grid-cols-2">
        <img
          src={parts}
          alt="Brake discs, timing kit and headlights on a workshop bench"
          width={1600}
          height={912}
          loading="lazy"
          className="w-full object-cover"
        />
        <div>
          <p className="eyebrow">A practical partner for the trade</p>
          <h2 className="mt-4 text-5xl font-semibold text-navy">
            From Deira, <span className="text-primary">to the region.</span>
          </h2>
          <p className="mt-6 text-muted-foreground">
            Al Doha General Trading imports, exports, distributes and retails branded vehicle spare
            parts, 4x4 body kits and passenger car accessories.
          </p>
          <p className="mt-4 text-muted-foreground">
            We bring together genuine OEM, high-quality Tijari aftermarket and reconditioned
            solutions for workshops, retailers, fleet managers and drivers. Our team understands the
            urgency behind every part request.
          </p>
          <p className="mt-8 font-display text-6xl font-semibold text-primary">1994</p>
          <p className="text-xs uppercase tracking-[0.15em]">Established in Dubai</p>
        </div>
      </section>
      <section className="bg-secondary py-20">
        <div className="container-site">
          <p className="eyebrow">How we work</p>
          <div className="mt-8 grid gap-px border border-border bg-border md:grid-cols-3">
            {principles.map(([t, d], i) => (
              <div key={t} className="bg-background p-8">
                <span className="index-num text-lg">0{i + 1}</span>
                <h3 className="mt-3 text-3xl font-semibold text-navy">{t}</h3>
                <p className="mt-3 text-muted-foreground">{d}</p>
              </div>
            ))}
          </div>
        </div>
      </section>
    </SiteLayout>
  );
}
