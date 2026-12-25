import { useCallback, useEffect, useState, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import useEmblaCarousel from "embla-carousel-react";
import { ArrowUpRight, ChevronLeft, ChevronRight, ShieldCheck, Truck } from "lucide-react";
import { useReducedMotion } from "framer-motion";
import hero from "@/assets/hero.jpg";
import trade from "@/assets/trade.jpg";
import { Aurora } from "@/components/react-bits/Aurora";
import { SplitText } from "@/components/react-bits/SplitText";
import { formatPrice, type Product } from "@/lib/catalog-meta";

const AUTOPLAY_MS = 6500;

type Slide = {
  id: string;
  eyebrow: string;
  title: ReactNode;
  body: string;
  image: string;
  imageAlt: string;
  actions: Array<{ label: string; to: "/products" | "/trade" | "/contact"; primary: boolean }>;
  meta?: Array<{ icon: typeof Truck; text: string }>;
};

const buildSlides = (featured: Product[]): Slide[] => [
  {
    id: "brand",
    eyebrow: "4x4 accessories · automotive styling · Dubai, UAE since 1994",
    title: (
      <>
        <SplitText as="span" text="The right part." delay={0.1} className="block" />
        <SplitText as="span" text="The right fit." delay={0.3} className="block text-primary" />
      </>
    ),
    body: "Your partner in 4x4 accessories and automotive solutions for SUVs, off-road vehicles, pickups and passenger cars.",
    image: hero,
    imageAlt: "Al Doha 4x4 accessories and automotive styling",
    actions: [
      { label: "Shop the range", to: "/products", primary: true },
      { label: "Trade & wholesale", to: "/trade", primary: false },
    ],
    meta: [
      { icon: Truck, text: "UAE-wide delivery or collection" },
      { icon: ShieldCheck, text: "Secure online payment" },
    ],
  },
  {
    id: "featured",
    eyebrow: "Featured this month",
    title: (
      <>
        <span className="block">Popular with</span>
        <span className="block text-primary">UAE drivers.</span>
      </>
    ),
    body: "Hand-picked lighting, styling and interior upgrades that our trade counter fits most often.",
    image: featured[0]?.image ?? hero,
    imageAlt: featured[0]?.name ?? "Featured automotive accessory",
    actions: [
      { label: "Browse products", to: "/products", primary: true },
      { label: "Check fitment", to: "/contact", primary: false },
    ],
  },
  {
    id: "promotions",
    eyebrow: "Offers & promotions",
    title: (
      <>
        <span className="block">Applied at</span>
        <span className="block text-primary">checkout.</span>
      </>
    ),
    body: "Enter a discount code or let automatic offers and bundles reduce your basket at checkout.",
    image: trade,
    imageAlt: "Al Doha trade counter in Deira, Dubai",
    actions: [
      { label: "Shop offers", to: "/products", primary: true },
      { label: "Talk to the trade desk", to: "/trade", primary: false },
    ],
  },
];

function FeaturedPanel({ products }: { products: Product[] }) {
  return (
    <div className="mt-8 grid gap-px border border-navy-foreground/20 bg-navy-foreground/20 sm:grid-cols-3">
      {products.map((product) => (
        <Link
          key={product.id}
          to="/products"
          className="group flex items-center gap-3 bg-navy/70 p-3 backdrop-blur transition-colors hover:bg-navy/90"
        >
          <span className="h-16 w-16 flex-none overflow-hidden bg-secondary">
            <img
              src={product.image}
              alt={product.name}
              loading="lazy"
              className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-105"
            />
          </span>
          <span className="min-w-0">
            <span className="block text-[0.6rem] uppercase tracking-[0.14em] text-primary">
              {product.category}
            </span>
            <span className="mt-0.5 block truncate font-display text-sm font-semibold uppercase text-navy-foreground">
              {product.name}
            </span>
            <span className="mt-0.5 block text-xs text-navy-foreground/80">
              {formatPrice(product.price)}
            </span>
          </span>
        </Link>
      ))}
    </div>
  );
}

export function HeroCarousel({ products }: { products: Product[] }) {
  const featured = products.slice(0, 3);
  const slides = buildSlides(featured);
  const reduced = useReducedMotion();
  const [emblaRef, emblaApi] = useEmblaCarousel({ loop: true, duration: 35 });
  const [selected, setSelected] = useState(0);
  const [paused, setPaused] = useState(false);

  const onSelect = useCallback(() => {
    if (!emblaApi) return;
    setSelected(emblaApi.selectedScrollSnap());
  }, [emblaApi]);

  useEffect(() => {
    if (!emblaApi) return;
    onSelect();
    emblaApi.on("select", onSelect);
    emblaApi.on("reInit", onSelect);
    return () => {
      emblaApi.off("select", onSelect);
      emblaApi.off("reInit", onSelect);
    };
  }, [emblaApi, onSelect]);

  useEffect(() => {
    if (!emblaApi || reduced || paused) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") emblaApi.scrollNext();
    }, AUTOPLAY_MS);
    return () => window.clearInterval(timer);
  }, [emblaApi, reduced, paused]);

  return (
    <section
      aria-roledescription="carousel"
      aria-label="Featured products, promotions and brand highlights"
      className="relative isolate overflow-hidden bg-navy text-navy-foreground"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocusCapture={() => setPaused(true)}
      onBlurCapture={() => setPaused(false)}
      onKeyDown={(event) => {
        if (event.key === "ArrowLeft") emblaApi?.scrollPrev();
        if (event.key === "ArrowRight") emblaApi?.scrollNext();
      }}
    >
      <div className="overflow-hidden" ref={emblaRef}>
        <div className="flex touch-pan-y">
          {slides.map((slide, index) => (
            <div
              key={slide.id}
              role="group"
              aria-roledescription="slide"
              aria-label={`${index + 1} of ${slides.length}: ${slide.eyebrow}`}
              className="relative min-w-0 flex-[0_0_100%]"
            >
              <img
                src={slide.image}
                alt={slide.imageAlt}
                width={1920}
                height={1088}
                loading={index === 0 ? "eager" : "lazy"}
                decoding="async"
                className="absolute inset-0 -z-10 h-full w-full object-cover opacity-40"
              />
              <div className="absolute inset-0 -z-10 bg-gradient-to-r from-navy via-navy/80 to-navy/40" />
              <Aurora className="-z-10" />

              <div className="container-site min-h-[34rem] py-20 md:min-h-[38rem] md:py-24">
                <p className="text-xs font-semibold uppercase tracking-[0.2em]">{slide.eyebrow}</p>
                <h1 className="mt-6 text-5xl font-semibold md:text-8xl">
                  {index === 0 ? slide.title : <span className="rise-in block">{slide.title}</span>}
                </h1>
                <p
                  className="rise-in mt-7 max-w-lg text-lg font-light opacity-90"
                  style={{ animationDelay: "0.35s" }}
                >
                  {slide.body}
                </p>
                <div
                  className="rise-in mt-9 flex flex-wrap items-center gap-6"
                  style={{ animationDelay: "0.5s" }}
                >
                  {slide.actions.map((action) => (
                    <Link
                      key={action.label}
                      to={action.to}
                      className={action.primary ? "btn-brand sheen" : "btn-ghost"}
                    >
                      {action.label} <ArrowUpRight size={14} />
                    </Link>
                  ))}
                </div>

                {slide.meta && (
                  <ul
                    className="rise-in mt-12 flex flex-wrap gap-x-10 gap-y-3 border-t border-navy-foreground/15 pt-6 text-xs font-semibold uppercase tracking-[0.12em] opacity-85"
                    style={{ animationDelay: "0.65s" }}
                  >
                    {slide.meta.map((item) => (
                      <li key={item.text} className="flex items-center gap-2">
                        <item.icon size={15} className="text-primary" />
                        {item.text}
                      </li>
                    ))}
                  </ul>
                )}

                {slide.id === "featured" && featured.length > 0 && (
                  <FeaturedPanel products={featured} />
                )}
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Controls */}
      <div className="container-site relative flex items-center justify-between gap-4 pb-8">
        <div className="flex items-center gap-2" role="group" aria-label="Choose a slide">
          {slides.map((slide, index) => (
            <button
              key={slide.id}
              type="button"
              aria-current={index === selected ? "true" : undefined}
              aria-label={`Go to slide ${index + 1}: ${slide.eyebrow}`}
              onClick={() => emblaApi?.scrollTo(index)}
              className={`h-1.5 transition-all ${
                index === selected
                  ? "w-10 bg-primary"
                  : "w-5 bg-navy-foreground/30 hover:bg-navy-foreground/60"
              }`}
            />
          ))}
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            aria-label="Previous slide"
            onClick={() => emblaApi?.scrollPrev()}
            className="inline-flex h-10 w-10 items-center justify-center border border-navy-foreground/30 transition-colors hover:border-primary hover:text-primary"
          >
            <ChevronLeft size={18} />
          </button>
          <button
            type="button"
            aria-label="Next slide"
            onClick={() => emblaApi?.scrollNext()}
            className="inline-flex h-10 w-10 items-center justify-center border border-navy-foreground/30 transition-colors hover:border-primary hover:text-primary"
          >
            <ChevronRight size={18} />
          </button>
        </div>
      </div>
    </section>
  );
}
