import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowUpRight, ChevronRight, Check, Phone, Clock, Truck } from "lucide-react";
import hero from "@/assets/hero.jpg";
import trade from "@/assets/trade.jpg";
import heroVideo from "@/assets/hero-4x4.mp4";
import { SiteLayout } from "@/components/site/SiteLayout";
import { brands, pad, PHONE_HREF, products } from "@/lib/site-data";
import { CountUp } from "@/components/react-bits/CountUp";
import { Button } from "@/components/ui/button";
import { motion, useReducedMotion } from "framer-motion";

export const Route = createFileRoute("/")({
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
      { property: "og:title", content: "Al Doha General Trading | 4x4 Accessories & Automotive Styling" },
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

function Index() {
  const reduced = useReducedMotion();
  return (
    <SiteLayout>
      
<section className="relative isolate overflow-hidden bg-navy text-navy-foreground">
  {/* Background Video */}
          {reduced ? (
          <img
            src={hero}
            alt="Al Doha 4x4 accessories and automotive styling"
            width={1920}
            height={1088}
            className="absolute inset-0 -z-10 h-full w-full object-cover opacity-60"
          />
        ) : (
          <video
            autoPlay
            loop
            muted
            playsInline
            poster={hero}
            className="absolute inset-0 -z-10 h-full w-full object-cover opacity-40"
          >
            <source src={heroVideo} type="video/mp4" />
          </video>
        )}


  {/* Contrast gradient overlay */}
  <div className="absolute inset-0 -z-10 bg-gradient-to-r from-navy via-navy/80 to-navy/40" />

  {/* Hero Content remains identical */}
  <div className="container-site py-24 md:py-25">
          <p className="text-xs font-semibold uppercase tracking-[0.2em]">
            4x4 accessories · automotive styling · Dubai, UAE since 1994
          </p>
          <h1 className="mt-6 text-6xl font-semibold md:text-9xl">
            The right part.
            <br />
            <span className="text-primary">The right fit.</span>
          </h1>
          <p className="mt-8 max-w-lg text-lg font-light opacity-90">
            Your partner in 4x4 accessories and automotive solutions for SUVs, off-road vehicles,
            pickups and passenger cars.
          </p>
          <div className="mt-10 flex flex-wrap items-center gap-8">
            <Link to="/products" className="btn-brand">
              Explore our range <ArrowUpRight size={14} />
            </Link>
            <Link to="/about" className="btn-ghost">
              Our story <ChevronRight size={14} />
            </Link>
          </div>
        </div>
      </section>

      <section className="bg-primary text-primary-foreground">
        <div className="container-site grid grid-cols-2 md:grid-cols-4">
          {stats.map(([n, l]) => (
            <div key={l} className="border-l border-primary-foreground/30 px-6 py-8 first:border-l-0 md:first:border-l">
              <p className="font-display text-5xl font-semibold"><CountUp to={parseInt(n)} suffix={n.replace(/\d/g, "")} digits={n === "05" ? 2 : 1} /></p>
              <p className="mt-2 text-xs uppercase tracking-[0.12em] opacity-90">{l}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="container-site grid items-center gap-14 py-24 md:grid-cols-2">
        <div className="relative">
          <img
            src={trade}
            alt="deira"
            width={711}
            height={682}
            loading="lazy"
            className=" w-full object-cover"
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

              <li  className="flex items-center gap-3">
              <Clock size={18} className="text-primary" />
              Fast answers from people who know accessories
              </li>

              <li  className="flex items-center gap-3">
              <Check size={18} className="text-primary" />
              Vehicle-specific selection for popular makes
              </li>

              <li  className="flex items-center gap-3">
              <Truck size={18} className="text-primary" />
              Trade-ready distribution across the UAE
               </li>
               
          </ul>
          <Link to="/about" className="btn-ghost mt-10">
            About <ChevronRight size={14} />
          </Link>
        </div>
      </section>

      <section className="bg-secondary py-24">
        <div className="container-site">
          <p className="eyebrow">02 / What we supply</p>
          <h2 className="mt-4 text-5xl font-semibold text-navy md:text-6xl">
            Accessories that keep <span className="text-primary">business moving.</span>
          </h2>
          <ul className="mt-12 grid gap-px border border-border bg-border md:grid-cols-2">
            {products.slice(0, 6).map((p, i) => (
              <motion.li key={p} {...(reduced ? {} : { whileHover: { x: 4 } })} transition={{ duration: 0.2 }}>
                <Link
                  to="/products"
                  className="group flex items-center gap-5 bg-background px-6 py-6 transition-colors hover:bg-navy hover:text-navy-foreground"
                >
                  <span className="index-num text-lg">{pad(i + 1)}</span>
                  <span className="flex-1 text-lg font-medium">{p}</span>
                  <ArrowUpRight size={18} className="opacity-40 group-hover:opacity-100" />
                </Link>
              </motion.li>
            ))}
          </ul>
           <motion.div className="mt-10 inline-block" {...(reduced ? {} : { whileHover: { y: -3 }, whileTap: { scale: 0.97 } })}>
           <Button asChild className="h-auto rounded-none p-0"><Link to="/products" className="btn-brand">
            View products <ArrowUpRight size={14} />
           </Link></Button>
           </motion.div>
        </div>
      </section>

      <section className="container-site py-24">
        <div className="flex flex-wrap items-end justify-between gap-6">
          <div>
            <p className="eyebrow">03 / Brand coverage</p>
            <h2 className="mt-4 text-5xl font-semibold text-navy md:text-6xl">
              One source. <span className="text-primary">Many marques.</span>
            </h2>
          </div>
          <Link to="/brands" className="btn-ghost">
            Brands <ChevronRight size={14} />
          </Link>
        </div>
        <ul className="mt-12 grid grid-cols-2 gap-px border border-border bg-border md:grid-cols-4">
          {brands.map((b) => (
            <li key={b} className="bg-background px-5 py-8 font-display text-2xl font-semibold uppercase text-navy">
              {b}
            </li>
          ))}
        </ul>
      </section>

      <section className="bg-primary py-20 text-navy-foreground">
        <div className="container-site flex flex-wrap items-center justify-between gap-8">
          <div>
            <p className="eyebrow">04 / Direct trade support</p>
            <h2 className="mt-4 text-5xl font-semibold md:text-6xl">Need accessories today?</h2>
            <p className="mt-4 max-w-max opacity-80">
              Talk to our team directly for availability, fitment and trade enquiries.
            </p>
          </div>
          <div className="flex flex-wrap gap-4  p-6  md:gap-6">
            <a href={PHONE_HREF} className="btn-brand bg-amber-50 text-black hover:bg-navy hover:text-navy-foreground shadow-lg">
              <Phone size={16} />
              Call us
            </a>
            <Link to="/contact" className="btn-brand border border-navy-foreground/40 px-6 py-3.5 shadow-lg ">
              Send enquiry
              <ArrowUpRight size={16} />

            </Link>
          </div>
        </div>
      </section>
    </SiteLayout>
  );
}
