import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowUpRight, ClipboardList, MessageCircle, Phone, ShieldCheck } from "lucide-react";
import { BrandLogo } from "@/components/site/BrandLogo";
import { PageHeader, SiteLayout } from "@/components/site/SiteLayout";
import { CountUp } from "@/components/react-bits/CountUp";
import { AnimatedGrid, Aurora } from "@/components/react-bits/Aurora";
import { SpotlightCard } from "@/components/react-bits/SpotlightCard";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import {
  PHONE_HREF,
  WHATSAPP_1,
  authorisedBrands,
  pageBanners,
  pad,
  shopFaqs,
  tradeBenefits,
  tradeSegments,
} from "@/lib/site-data";
import { motion, useReducedMotion } from "framer-motion";

export const Route = createFileRoute("/trade")({
  head: () => ({
    meta: [
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
      { title: "Trade & Wholesale Supply | 4x4 Accessories Distributor | Al Doha" },
      {
        name: "description",
        content:
          "Trade and wholesale supply of 4x4 accessories, automotive lighting, exterior styling and electronics for retailers, workshops, fleets and traders across the UAE.",
      },
      { property: "og:title", content: "Trade & Wholesale Supply | Al Doha General Trading" },
      {
        property: "og:description",
        content:
          "Bulk and mixed-range accessory supply from Dubai — trade pricing, vehicle-specific sourcing and UAE-wide distribution.",
      },
    ],
  }),
  component: Trade,
});

const tradeStats = [
  ["1994", "Trading since"],
  ["07", "Authorised brands"],
  ["05", "UAE branches"],
  ["20k+", "Lines in stock"],
] as const;

const steps = [
  [
    "Send your requirement list",
    "Share the items, quantities and vehicle details by email or WhatsApp — a spreadsheet or a photo of your list both work.",
  ],
  [
    "We confirm and quote",
    "Our desk checks availability against live stock and comes back line by line with pricing and lead times.",
  ],
  [
    "Collect or receive",
    "Pick up from a Deira, Ras Al Khor or Sharjah counter, or arrange UAE-wide delivery to your premises.",
  ],
];

function Trade() {
  const reduced = useReducedMotion();
  return (
    <SiteLayout>
      <PageHeader
        eyebrow="Trade & wholesale / 02"
        title="Supply built for the trade."
        image={pageBanners.trade}
        imageAlt="Boxed automotive accessories and parts ready for trade distribution in Dubai"
      >
        We supply automotive retailers, workshops, fleets and trading companies across the UAE with
        4x4 accessories, lighting, styling and electronics — backed by a named account contact.
      </PageHeader>

      <section className="bg-navy text-navy-foreground">
        <div className="container-site grid grid-cols-2 md:grid-cols-4">
          {tradeStats.map(([n, l]) => (
            <div
              key={l}
              className="border-l border-navy-foreground/20 px-6 py-8 first:border-l-0 md:first:border-l"
            >
              <p className="font-display text-5xl font-semibold text-primary">
                <CountUp
                  to={parseInt(n) || 0}
                  suffix={n.replace(/\d/g, "")}
                  digits={n.startsWith("0") ? 2 : 1}
                />
              </p>
              <p className="mt-2 text-xs uppercase tracking-[0.12em] opacity-80">{l}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="container-site py-24">
        <div className="flex flex-wrap items-end justify-between gap-6">
          <div>
            <p className="eyebrow">01 / Who we serve</p>
            <h2 className="mt-4 text-5xl font-semibold text-navy md:text-6xl">
              One desk, <span className="text-primary">every trade customer.</span>
            </h2>
          </div>
          <p className="max-w-md text-muted-foreground">
            If you resell, fit or operate vehicles, we can supply the accessory lines that keep your
            business moving.
          </p>
        </div>
        <div className="mt-12 grid gap-px border border-border bg-border sm:grid-cols-2 lg:grid-cols-4">
          {tradeSegments.map(([title, desc], i) => (
            <SpotlightCard key={title} className="cell-hover bg-background p-8">
              <span className="index-num text-lg">{pad(i + 1)}</span>
              <h3 className="mt-3 font-display text-2xl font-semibold uppercase text-navy">
                {title}
              </h3>
              <p className="mt-3 text-sm text-muted-foreground">{desc}</p>
            </SpotlightCard>
          ))}
        </div>
      </section>

      <section className="relative isolate overflow-hidden bg-secondary py-24">
        <AnimatedGrid className="-z-10" />
        <div className="container-site">
          <p className="eyebrow">02 / What the programme includes</p>
          <h2 className="mt-4 text-5xl font-semibold text-navy md:text-6xl">
            Benefits of <span className="text-primary">a trade account.</span>
          </h2>
          <div className="mt-12 grid gap-px border border-border bg-border md:grid-cols-2 lg:grid-cols-3">
            {tradeBenefits.map(([title, desc]) => (
              <div key={title} className="cell-hover flex gap-4 bg-background p-8">
                <ShieldCheck size={22} className="mt-0.5 flex-none text-primary" />
                <div>
                  <h3 className="font-display text-xl font-semibold uppercase text-navy">
                    {title}
                  </h3>
                  <p className="mt-2 text-sm text-muted-foreground">{desc}</p>
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="container-site py-24">
        <div className="flex flex-wrap items-end justify-between gap-6">
          <div>
            <p className="eyebrow">03 / How to order</p>
            <h2 className="mt-4 text-5xl font-semibold text-navy md:text-6xl">
              Three steps to <span className="text-primary">your stock.</span>
            </h2>
          </div>
          <a href={WHATSAPP_1.href} className="btn-ghost">
            <MessageCircle size={14} /> Send a list now
          </a>
        </div>
        <ol className="mt-12 grid gap-px border border-border bg-border md:grid-cols-3">
          {steps.map(([title, desc], i) => (
            <li key={title} className="cell-hover bg-background p-8">
              <span className="font-display text-5xl font-semibold text-primary/25">
                {pad(i + 1)}
              </span>
              <h3 className="mt-4 font-display text-xl font-semibold uppercase text-navy">
                {title}
              </h3>
              <p className="mt-3 text-sm text-muted-foreground">{desc}</p>
            </li>
          ))}
        </ol>
      </section>

      <section className="relative isolate overflow-hidden bg-secondary py-24">
        <AnimatedGrid className="-z-10" />
        <Aurora tone="light" className="-z-10" />
        <div className="container-site">
          <div className="flex flex-wrap items-end justify-between gap-6">
            <div>
              <p className="eyebrow">04 / Authorised dealer brands</p>
              <h2 className="mt-4 text-5xl font-semibold text-navy md:text-6xl">
                Exclusive brands, <span className="text-primary">trade ready.</span>
              </h2>
            </div>
            <p className="max-w-md text-muted-foreground">
              We are proud to be the exclusive distributor for top Chinese, Thai and Taiwanese
              brands in the UAE — all available to our trade accounts.
            </p>
          </div>
          <ul className="mt-12 grid grid-cols-2 gap-px border border-border bg-border sm:grid-cols-3 lg:grid-cols-4">
            {authorisedBrands.map((brand) => (
              <li
                key={brand}
                className="flex min-h-32 items-center justify-center bg-background p-6"
              >
                <BrandLogo name={brand} />
              </li>
            ))}
            <li className="flex min-h-32 flex-col items-center justify-center gap-2 bg-navy p-6 text-center text-navy-foreground">
              <span className="font-display text-lg font-semibold uppercase tracking-[0.12em]">
                And more in stock
              </span>
              <Link
                to="/products"
                className="text-[0.65rem] uppercase tracking-[0.14em] text-primary hover:underline"
              >
                Browse the catalogue
              </Link>
            </li>
          </ul>
        </div>
      </section>

      <section className="container-site grid gap-14 py-24 lg:grid-cols-[1fr_1.3fr]">
        <div>
          <p className="eyebrow">05 / Trade questions</p>
          <h2 className="mt-4 text-5xl font-semibold text-navy md:text-6xl">
            Answers for <span className="text-primary">buyers.</span>
          </h2>
          <p className="mt-6 text-muted-foreground">
            Setting up a trade account or sourcing a specific part? Send the requirement and our
            desk will take it from there.
          </p>
        </div>
        <Accordion type="single" collapsible className="border-t border-border">
          {shopFaqs.map(([question, answer], i) => (
            <AccordionItem
              key={question}
              value={`trade-faq-${i}`}
              className="border-b border-border"
            >
              <AccordionTrigger className="py-5 text-left font-display text-lg font-semibold uppercase tracking-wide text-navy hover:no-underline">
                {question}
              </AccordionTrigger>
              <AccordionContent className="max-w-2xl text-base text-muted-foreground">
                {answer}
              </AccordionContent>
            </AccordionItem>
          ))}
        </Accordion>
      </section>

      <section className="bg-primary py-20 text-navy-foreground">
        <div className="container-site flex flex-wrap items-center justify-between gap-8">
          <div>
            <p className="eyebrow">06 / Open a trade account</p>
            <h2 className="mt-4 text-5xl font-semibold md:text-6xl">Let's supply your business.</h2>
            <p className="mt-4 max-w-max opacity-80">
              Send your requirement list or call the trade desk — we will quote line by line.
            </p>
          </div>
          <div className="flex flex-wrap gap-4 p-6 md:gap-6">
            <motion.div
              className="inline-block"
              {...(reduced ? {} : { whileHover: { y: -3 }, whileTap: { scale: 0.97 } })}
            >
              <Link
                to="/contact"
                className="btn-brand bg-amber-50 text-black shadow-lg hover:bg-navy hover:text-navy-foreground"
              >
                <ClipboardList size={16} />
                Request trade pricing
              </Link>
            </motion.div>
            <a
              href={PHONE_HREF}
              className="btn-brand border border-navy-foreground/40 px-6 py-3.5 shadow-lg"
            >
              <Phone size={16} />
              Call the desk
            </a>
            <Link to="/products" className="btn-ghost !text-navy-foreground">
              Shop online <ArrowUpRight size={14} />
            </Link>
          </div>
        </div>
      </section>
    </SiteLayout>
  );
}
