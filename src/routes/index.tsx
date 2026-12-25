import { createFileRoute, Link } from "@tanstack/react-router";
import {
  ArrowUpRight,
  Check,
  ChevronRight,
  Clock,
  MessageCircle,
  Phone,
  ShieldCheck,
  Truck,
} from "lucide-react";
import trade from "@/assets/trade.jpg";
import { SiteLayout } from "@/components/site/SiteLayout";
import { HeroCarousel } from "@/components/site/HeroCarousel";
import { BrandLogo } from "@/components/site/BrandLogo";
import { FavouriteButton } from "@/components/site/FavouriteButton";
import { Aurora, AnimatedGrid } from "@/components/react-bits/Aurora";
import { CountUp } from "@/components/react-bits/CountUp";
import { Marquee } from "@/components/react-bits/Marquee";
import { SpotlightCard } from "@/components/react-bits/SpotlightCard";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import { Button } from "@/components/ui/button";
import {
  PHONE_HREF,
  WHATSAPP_1,
  authorisedBrands,
  pad,
  shopFaqs,
  vehicleMakes,
} from "@/lib/site-data";
import { formatPrice } from "@/lib/catalog-meta";
import { getHomeData } from "@/lib/catalog";
import { motion, useReducedMotion } from "framer-motion";

export const Route = createFileRoute("/")({
  loader: async () => await getHomeData(),
  head: () => ({
    meta: [
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
      { title: "Al Doha General Trading | 4x4 Accessories & Automotive Styling" },
      {
        name: "description",
        content:
          "UAE partner for 4x4 accessories, off-road styling, automotive lighting and car electronics. Serving SUVs, pickups and passenger cars from Dubai since 1994.",
      },
      {
        property: "og:title",
        content: "Al Doha General Trading | 4x4 Accessories & Automotive Styling",
      },
      {
        property: "og:description",
        content: "4x4 accessories, off-road styling and automotive lighting from Dubai since 1994.",
      },
    ],
  }),
  component: Index,
});

const stats = [
  ["30+", "Years of trade expertise"],
  ["05", "Active UAE locations"],
  ["08", "Vehicle brand families"],
  ["360°", "Accessories & solutions"],
] as const;

// Scrolling ribbon under the hero: the brands we carry plus what we supply.
const ribbon = [
  ...authorisedBrands,
  "4x4 accessories",
  "Automotive lighting",
  "Interior & electronics",
  "Trade & wholesale supply",
];

const advantage = [
  { icon: Clock, text: "Fast answers from people who know accessories" },
  { icon: Check, text: "Vehicle-specific selection for popular makes" },
  { icon: Truck, text: "Trade-ready distribution across the UAE" },
  { icon: ShieldCheck, text: "Authorised distribution for leading brands" },
];

function Index() {
  const { featured, categories } = Route.useLoaderData();
  const featuredProducts = featured.slice(0, 4);
  const reduced = useReducedMotion();
  return (
    <SiteLayout>
      <HeroCarousel products={featuredProducts} />

      <section className="bg-primary text-primary-foreground">
        <div className="container-site grid grid-cols-2 md:grid-cols-4">
          {stats.map(([n, l]) => (
            <div
              key={l}
              className="border-l border-primary-foreground/30 px-6 py-8 first:border-l-0 md:first:border-l"
            >
              <p className="font-display text-5xl font-semibold">
                <CountUp
                  to={parseInt(n)}
                  suffix={n.replace(/\d/g, "")}
                  digits={n === "05" ? 2 : 1}
                />
              </p>
              <p className="mt-2 text-xs uppercase tracking-[0.12em] opacity-90">{l}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="border-y border-navy-foreground/10 bg-navy py-5 text-navy-foreground">
        <Marquee items={ribbon} />
      </section>

      <section className="container-site grid items-center gap-14 py-24 md:grid-cols-2">
        <div className="relative">
          <span
            className="absolute -bottom-5 -right-5 h-full w-full border-2 border-primary/50"
            aria-hidden="true"
          />
          <img
            src={trade}
            alt="Al Doha trade counter in Deira, Dubai"
            width={711}
            height={682}
            loading="lazy"
            className="relative w-full object-cover"
          />
        </div>
        <div>
          <p className="eyebrow">01 / Our advantage</p>
          <h2 className="mt-4 text-5xl font-semibold text-navy md:text-6xl">
            A trusted name in automotive trade
          </h2>
          <p className="mt-6 text-lg text-muted-foreground">
            From the heart of Deira to workshops and markets across the region, we keep automotive
            businesses moving with 4x4 accessories, lighting and styling products — backed by
            responsive service.
          </p>
          <ul className="mt-8 space-y-3">
            {advantage.map((item) => (
              <li key={item.text} className="flex items-center gap-3">
                <item.icon size={18} className="flex-none text-primary" />
                {item.text}
              </li>
            ))}
          </ul>
          <Link to="/about" className="btn-ghost mt-10">
            About us <ChevronRight size={14} />
          </Link>
        </div>
      </section>

      <section className="relative isolate overflow-hidden bg-secondary py-24">
        <AnimatedGrid className="-z-10" />
        <Aurora tone="light" className="-z-10" />
        <div className="container-site">
          <div className="flex flex-wrap items-end justify-between gap-6">
            <div>
              <p className="eyebrow">02 / Shop the range</p>
              <h2 className="mt-4 text-5xl font-semibold text-navy md:text-6xl">
                Every upgrade. <span className="text-primary">One order.</span>
              </h2>
            </div>
            <p className="max-w-md text-muted-foreground">
              Browse by category, choose the options that suit your vehicle and check out securely
              online.
            </p>
          </div>
          <div className="mt-12 grid gap-px border border-border bg-border sm:grid-cols-2 lg:grid-cols-4">
            {categories.map((category, i) => (
              <SpotlightCard key={category.slug} className="group bg-background">
                <Link
                  to="/products"
                  search={{ cat: category.slug }}
                  className="flex h-full flex-col"
                >
                  <span className="relative block aspect-[4/3] overflow-hidden bg-navy">
                    <img
                      src={category.image}
                      alt={category.title}
                      loading="lazy"
                      className="h-full w-full object-cover opacity-90 transition-transform duration-700 group-hover:scale-105"
                    />
                    <span className="absolute left-4 top-4 bg-navy/90 px-2 py-1 font-display text-xs font-semibold tracking-[0.14em] text-navy-foreground">
                      {pad(i + 1)}
                    </span>
                  </span>
                  <span className="flex flex-1 flex-col p-6">
                    <span className="font-display text-xl font-semibold uppercase text-navy">
                      {category.title}
                    </span>
                    <span className="mt-2 flex-1 text-sm text-muted-foreground">
                      {category.blurb}
                    </span>
                    <span className="mt-5 flex items-center justify-between text-xs font-semibold uppercase tracking-[0.12em] text-muted-foreground">
                      {category.count.toLocaleString("en-AE")} products
                      <ArrowUpRight
                        size={14}
                        className="text-primary transition-transform duration-300 group-hover:-translate-y-0.5 group-hover:translate-x-0.5"
                      />
                    </span>
                  </span>
                </Link>
              </SpotlightCard>
            ))}
          </div>
        </div>
      </section>

      <section className="container-site py-24">
        <div className="flex flex-wrap items-end justify-between gap-6">
          <div>
            <p className="eyebrow">03 / In demand</p>
            <h2 className="mt-4 text-5xl font-semibold text-navy md:text-6xl">
              Popular this month
            </h2>
          </div>
          <motion.div
            className="inline-block"
            {...(reduced ? {} : { whileHover: { y: -3 }, whileTap: { scale: 0.97 } })}
          >
            <Button asChild className="h-auto rounded-none p-0">
              <Link to="/products" className="btn-ghost">
                All {featuredProducts.length > 0 && "products"} <ArrowUpRight size={14} />
              </Link>
            </Button>
          </motion.div>
        </div>
        <div className="mt-12 grid gap-6 sm:grid-cols-2 lg:grid-cols-4">
          {featuredProducts.map((product) => (
            <SpotlightCard
              key={product.id}
              className="card-lift group flex flex-col border border-border bg-background"
            >
              <Link to="/products" search={{ q: product.name }} className="flex h-full flex-col">
                <span className="relative block aspect-[4/3] overflow-hidden bg-secondary">
                  <img
                    src={product.image}
                    alt={product.name}
                    loading="lazy"
                    className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-105"
                  />
                  <span className="absolute left-3 top-3 bg-navy/90 px-2 py-1 text-[0.6rem] font-semibold uppercase tracking-[0.12em] text-navy-foreground">
                    {product.category}
                  </span>
                </span>
                <span className="flex flex-1 flex-col p-5">
                  <span className="text-[0.65rem] uppercase tracking-[0.12em] text-muted-foreground">
                    {product.inStock ? "In stock" : "Sold out"}
                  </span>
                  <span
                    title={product.name}
                    className="mt-1 line-clamp-2 font-display text-xl font-semibold uppercase text-navy"
                  >
                    {product.name}
                  </span>
                  <span className="mt-auto pt-4 font-display text-2xl font-semibold text-primary">
                    {formatPrice(product.price)}
                  </span>
                </span>
              </Link>
              {/* Kept outside the link so the button never nests inside an anchor. */}
              <FavouriteButton
                id={product.id}
                name={product.name}
                className="absolute bottom-3 right-3"
              />
            </SpotlightCard>
          ))}
        </div>
      </section>

      <section className="relative isolate overflow-hidden bg-secondary py-24">
        <AnimatedGrid className="-z-10" />
        <Aurora tone="light" className="-z-10" />
        <div className="container-site">
          <div className="flex flex-wrap items-end justify-between gap-6">
            <div>
              <p className="eyebrow">04 / Authorised dealer brands</p>
              <h2 className="mt-4 text-5xl font-semibold text-navy md:text-6xl">
                Trusted global <span className="text-primary">brands.</span>
              </h2>
            </div>
            <p className="max-w-md text-muted-foreground">
              We are proud to be the exclusive distributor for top Chinese, Thai and Taiwanese
              brands in the UAE.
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
                to="/trade"
                className="text-[0.65rem] uppercase tracking-[0.14em] text-primary hover:underline"
              >
                Ask the trade desk
              </Link>
            </li>
          </ul>
        </div>
      </section>

      <section className="container-site py-24">
        <div className="flex flex-wrap items-end justify-between gap-6">
          <div>
            <p className="eyebrow">05 / Vehicle coverage</p>
            <h2 className="mt-4 text-5xl font-semibold text-navy md:text-6xl">
              Built around <span className="text-primary">your vehicle.</span>
            </h2>
          </div>
          <p className="max-w-md text-muted-foreground">
            Our catalogue is organised around popular makes and model families — SUVs, 4x4s, pickups
            and passenger cars.
          </p>
        </div>
        <div className="mt-12 grid gap-px border border-border bg-border sm:grid-cols-2 lg:grid-cols-3">
          {vehicleMakes.map((vehicle, i) => (
            <div key={vehicle.make} className="cell-hover bg-background p-8">
              <span className="index-num text-lg">{pad(i + 1)}</span>
              <h3 className="mt-3 text-3xl font-semibold text-navy">{vehicle.make}</h3>
              <ul className="mt-4 space-y-1.5 text-sm text-muted-foreground">
                {vehicle.models.map((model) => (
                  <li key={model} className="flex items-center gap-3">
                    <span className="h-1 w-1 flex-none bg-primary" /> {model}
                  </li>
                ))}
              </ul>
            </div>
          ))}
          <div className="cell-hover flex flex-col justify-between bg-background p-8">
            <p className="text-sm text-muted-foreground">
              Availability and fitment vary by model year, trim and specification. Confirm fitment
              with our team before ordering.
            </p>
            <Link to="/contact" className="btn-brand mt-8 self-start">
              Check fitment <ArrowUpRight size={14} />
            </Link>
          </div>
        </div>
      </section>

      <section className="relative isolate overflow-hidden bg-secondary py-24">
        <AnimatedGrid className="-z-10" />
        <Aurora tone="light" className="-z-10" />
        <div className="container-site grid gap-14 lg:grid-cols-[1fr_1.3fr]">
          <div>
            <p className="eyebrow">06 / Good to know</p>
            <h2 className="mt-4 text-5xl font-semibold text-navy md:text-6xl">
              Ordering, <span className="text-primary">answered.</span>
            </h2>
            <p className="mt-6 text-muted-foreground">
              Can't find what you need, or ordering for a workshop or fleet? Our team can take the
              order manually and source beyond the online catalogue.
            </p>
            <div className="mt-8 flex flex-wrap gap-4">
              <a href={PHONE_HREF} className="btn-brand">
                <Phone size={14} /> Call the office
              </a>
              <a href={WHATSAPP_1.href} className="btn-ghost">
                <MessageCircle size={14} /> WhatsApp
              </a>
            </div>
          </div>
          <Accordion type="single" collapsible className="border-t border-border">
            {shopFaqs.map(([question, answer], i) => (
              <AccordionItem key={question} value={`faq-${i}`} className="border-b border-border">
                <AccordionTrigger className="py-5 text-left font-display text-lg font-semibold uppercase tracking-wide text-navy hover:no-underline">
                  {question}
                </AccordionTrigger>
                <AccordionContent className="max-w-2xl text-base text-muted-foreground">
                  {answer}
                </AccordionContent>
              </AccordionItem>
            ))}
          </Accordion>
        </div>
      </section>

      <section className="bg-primary py-20 text-navy-foreground">
        <div className="container-site flex flex-wrap items-center justify-between gap-8">
          <div>
            <p className="eyebrow">07 / Direct support</p>
            <h2 className="mt-4 text-5xl font-semibold md:text-6xl">Need accessories today?</h2>
            <p className="mt-4 max-w-max opacity-80">
              Talk to our team directly for availability, fitment and trade enquiries.
            </p>
          </div>
          <div className="flex flex-wrap gap-4 p-6 md:gap-6">
            <a
              href={PHONE_HREF}
              className="btn-brand bg-amber-50 text-black shadow-lg hover:bg-navy hover:text-navy-foreground"
            >
              <Phone size={16} />
              Call us
            </a>
            <Link
              to="/trade"
              className="btn-brand border border-navy-foreground/40 px-6 py-3.5 shadow-lg"
            >
              Trade desk
              <ArrowUpRight size={16} />
            </Link>
          </div>
        </div>
      </section>
    </SiteLayout>
  );
}
