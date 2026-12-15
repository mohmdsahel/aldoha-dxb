import { createFileRoute } from "@tanstack/react-router";
import parts from "@/assets/parts.jpg";
import { PageHeader, SiteLayout } from "@/components/site/SiteLayout";
import { AnimatedGrid, Aurora } from "@/components/react-bits/Aurora";
import { leadership, pageBanners, services } from "@/lib/site-data";

export const Route = createFileRoute("/about")({
  head: () => ({
    meta: [
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
      { title: "About Al Doha General Trading | 4x4 Accessories Since 1994" },
      {
        name: "description",
        content:
          "Established automotive trading company in Deira, Dubai since 1994 — focused on 4x4 accessories, off-road styling, automotive lighting and vehicle electronics.",
      },
      { property: "og:title", content: "About Al Doha General Trading" },
      {
        property: "og:description",
        content: "Built on experience. Focused on 4x4. Your partner in accessories since 1994.",
      },
    ],
  }),
  component: About,
});

const principles = [
  ["Trade-first thinking", "We speak the language of retailers, workshops and trading companies."],
  [
    "Range with purpose",
    "A wide accessory mix, organised around the makes and models that matter.",
  ],
  ["Straight answers", "Clear availability, practical alternatives and responsive support."],
];

function About() {
  return (
    <SiteLayout>
      <PageHeader
        eyebrow="About Al Doha / 01"
        title="Built on experience. Focused on 4x4."
        image={pageBanners.about}
        imageAlt="Al Doha automotive accessories and parts warehouse in Dubai"
      >
        Al Doha General Trading is an established automotive trading company based in Dubai, United
        Arab Emirates, serving the automotive market since 1994.
      </PageHeader>
      <section className="container-site grid items-center gap-14 py-20 md:grid-cols-2">
        <div className="relative">
          <span
            className="absolute -bottom-5 -right-5 h-full w-full border-2 border-primary/50"
            aria-hidden="true"
          />
          <img
            src={parts}
            alt="4x4 accessories, lighting and styling products on a trade counter"
            width={1600}
            height={912}
            loading="lazy"
            className="relative w-full object-cover"
          />
        </div>
        <div>
          <p className="eyebrow">Your partner in 4x4 accessories</p>
          <h2 className="mt-4 text-5xl font-semibold text-navy">
            From Deira, <span className="text-primary">to the region.</span>
          </h2>
          <p className="mt-6 text-muted-foreground">
            With a primary focus on 4x4 accessories, off-road styling, exterior upgrades, automotive
            lighting, interior accessories and vehicle electronics, we offer a diverse range of
            products designed to enhance vehicle appearance, functionality, comfort and
            practicality.
          </p>
          <p className="mt-4 text-muted-foreground">
            Our portfolio caters to popular SUVs, 4x4 vehicles, pickups and passenger cars. We
            support automotive retailers, workshops, wholesalers, trading companies and individual
            customers with a wide variety of accessory options.
          </p>
          <p className="mt-8 font-display text-6xl font-semibold text-primary">1994</p>
          <p className="text-xs uppercase tracking-[0.15em]">Established in Dubai</p>
        </div>
      </section>
      <section className="relative isolate overflow-hidden bg-secondary py-20">
        <AnimatedGrid className="-z-10" />
        <Aurora tone="light" className="-z-10" />
        <div className="container-site">
          <p className="eyebrow">Our services</p>
          <h2 className="mt-4 text-5xl font-semibold text-navy md:text-6xl">
            What we do <span className="text-primary">best.</span>
          </h2>
          <div className="mt-8 grid gap-px border border-border bg-border md:grid-cols-3">
            {services.map(([t, d], i) => (
              <div key={t} className="cell-hover bg-background p-8">
                <span className="index-num text-lg">0{i + 1}</span>
                <h3 className="mt-3 text-2xl font-semibold text-navy">{t}</h3>
                <p className="mt-3 text-muted-foreground">{d}</p>
              </div>
            ))}
          </div>
        </div>
      </section>
      <section className="container-site py-20">
        <p className="eyebrow">A message from our leadership</p>
        <h2 className="mt-4 text-5xl font-semibold text-navy md:text-6xl">
          Our shared <span className="text-primary">commitment.</span>
        </h2>
        <div className="mt-10 grid gap-px border border-border bg-border md:grid-cols-2">
          {leadership.map((person) => (
            <figure key={person.name} className="cell-hover bg-background p-8 md:p-10">
              <span className="flex h-14 w-14 items-center justify-center rounded-full bg-navy font-display text-lg font-semibold text-navy-foreground">
                {person.initials}
              </span>
              <blockquote className="mt-6 text-lg text-muted-foreground">
                &ldquo;{person.quote}&rdquo;
              </blockquote>
              <figcaption className="mt-6">
                <p className="font-display text-2xl font-semibold uppercase text-navy">
                  {person.name}
                </p>
                <p className="mt-1 text-xs font-semibold uppercase tracking-[0.15em] text-primary">
                  {person.role}
                </p>
              </figcaption>
            </figure>
          ))}
        </div>
      </section>
      <section className="relative isolate overflow-hidden bg-secondary py-20">
        <AnimatedGrid className="-z-10" />
        <Aurora tone="light" className="-z-10" />
        <div className="container-site">
          <p className="eyebrow">How we work</p>
          <div className="mt-8 grid gap-px border border-border bg-border md:grid-cols-3">
            {principles.map(([t, d], i) => (
              <div key={t} className="cell-hover bg-background p-8">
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
