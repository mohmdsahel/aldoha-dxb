import { Link } from "@tanstack/react-router";
import { useState, type ReactNode } from "react";
import { ArrowUpRight, Mail, Menu, MessageCircle, Phone, X } from "lucide-react";
import { Logo } from "./Logo";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { Button } from "@/components/ui/button";
import { ScrollAnimations } from "./ScrollAnimations";
import { EMAIL, PHONE, PHONE_HREF, SHOP_PHONE, SHOP_PHONE_HREF, WHATSAPP_1, WHATSAPP_2 } from "@/lib/site-data";

const nav = [
  { to: "/about", label: "About" },
  { to: "/products", label: "Products" },
  { to: "/brands", label: "Brands" },
  { to: "/branches", label: "Branches" },
  { to: "/contact", label: "Contact" },
] as const;

export function SiteLayout({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const reduced = useReducedMotion();
  return (
    <div className="min-h-screen bg-background text-foreground">
      <div className="bg-navy text-navy-foreground">
        <div className="container-site flex items-center justify-between py-2 text-[0.65rem] font-semibold uppercase tracking-[0.15em]">
          <span className="hidden opacity-70 sm:block">UAE's 4x4 accessories & styling network</span>
          <div className="flex items-center gap-4 sm:gap-5">
            <a href={PHONE_HREF} className="hover:text-primary">
              {PHONE}
            </a>
            <span className="text-primary">•</span>
            <a href={`mailto:${EMAIL}`} className="normal-case tracking-wider hover:text-primary">
              {EMAIL}
            </a>
          </div>
        </div>
      </div>

      <header className="sticky top-0 z-40 border-b border-border bg-background/95 backdrop-blur">
        <div className="container-site flex items-center justify-between py-3">
          <Link to="/" aria-label="Al Doha General Trading home" onClick={() => setOpen(false)}>
            <Logo />
          </Link>
          <nav className="hidden items-center gap-7 text-sm font-medium md:flex">
            {nav.map((n) => (
              <Link
                key={n.to}
                to={n.to}
                className="text-muted-foreground transition-colors hover:text-foreground"
                activeProps={{ className: "text-foreground" }}
              >
                {n.label}
              </Link>
            ))}
            <Link to="/contact" className="btn-brand !py-3">
              Contact <ArrowUpRight size={14} />
            </Link>
          </nav>
          <Button variant="ghost" size="icon"
            className="md:hidden"
            aria-label="Toggle menu"
            onClick={() => setOpen((v) => !v)}
          >
            {open ? <X /> : <Menu />}
          </Button>
        </div>
        <AnimatePresence>
        {open && (
          <motion.nav initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} transition={{ duration: reduced ? 0 : 0.25 }} className="container-site flex flex-col gap-1 overflow-hidden border-t border-border pb-4 md:hidden">
            {nav.map((n) => (
              <Link
                key={n.to}
                to={n.to}
                onClick={() => setOpen(false)}
                className="py-3 text-sm font-medium"
              >
                {n.label}
              </Link>
            ))}
          </motion.nav>
        )}
        </AnimatePresence>
      </header>

      <ScrollAnimations>{children}</ScrollAnimations>

      <footer className="mt-24 bg-navy text-navy-foreground">
        <div className="container-site grid gap-10 py-14 md:grid-cols-3">
          <div>
            <Logo />
            <p className="mt-5 max-w-xs text-sm opacity-70">
              Your partner in 4x4 accessories, automotive styling and car accessories. Trading from
              Dubai since 1994.
            </p>
          </div>
          <div className="text-sm">
            <p className="eyebrow mb-4">Explore</p>
            <ul className="space-y-2 opacity-80">
              {nav.map((n) => (
                <li key={n.to}>
                  <Link to={n.to} className="hover:text-primary">
                    {n.label}
                  </Link>
                </li>
              ))}
            </ul>
          </div>
          <div className="text-sm">
            <p className="eyebrow mb-4">Contact</p>
            <ul className="space-y-2 opacity-80">
              <li>
                <a href={PHONE_HREF}>{PHONE}</a>
              </li>
              <li>
                <a href={SHOP_PHONE_HREF}>{SHOP_PHONE}</a>
              </li>
              <li>
                <a href={`mailto:${EMAIL}`}>{EMAIL}</a>
              </li>
              <li>P.O. Box 25087, Dubai, UAE</li>
            </ul>
          </div>
        </div>
        <div className="border-t border-navy-foreground/10 py-5 text-center text-xs opacity-60">
          © {new Date().getFullYear()} Al Doha General Trading. All rights reserved.
        </div>
      </footer>

      <motion.div initial={false} animate={{ y: 0 }} className="fixed bottom-4 right-4 z-50 flex flex-col gap-2 sm:flex-row">
        <motion.div {...(reduced ? {} : { whileHover: { y: -4 }, whileTap: { scale: 0.97 } })}>
        <Button asChild className="h-auto rounded-none p-0"><a
          href={PHONE_HREF}
          className="inline-flex items-center gap-2 bg-navy px-4 py-3 text-xs font-semibold uppercase tracking-wider text-navy-foreground shadow-lg"
        >
          <Phone size={16} /> Call us
        </a></Button>
        </motion.div>
        <motion.div {...(reduced ? {} : { whileHover: { y: -4 }, whileTap: { scale: 0.97 } })}>
        <Button asChild className="h-auto rounded-none p-0"><a
          href={WHATSAPP_1.href}
          className="inline-flex items-center gap-2 bg-whatsapp px-4 py-3 text-xs font-semibold uppercase tracking-wider text-whatsapp-foreground shadow-lg"
        >
          <MessageCircle size={16} /> WhatsApp us
        </a></Button>
        </motion.div>
        <a
          href={WHATSAPP_2.href}
          className="hidden items-center gap-2 bg-whatsapp px-4 py-3 text-xs font-semibold uppercase tracking-wider text-whatsapp-foreground shadow-lg lg:inline-flex"
        >
          <MessageCircle size={16} /> {WHATSAPP_2.label}
        </a>
      </motion.div>
    </div>
  );
}

export function PageHeader({
  eyebrow,
  title,
  children,
}: {
  eyebrow: string;
  title: ReactNode;
  children?: ReactNode;
}) {
  return (
    <section className="border-b border-border bg-secondary">
      <div className="container-site py-16 md:py-24">
        <p className="eyebrow">{eyebrow}</p>
        <h1 className="mt-4 text-5xl font-bold text-navy md:text-7xl">{title}</h1>
        {children && <p className="mt-6 max-w-xl text-lg text-muted-foreground">{children}</p>}
      </div>
    </section>
  );
}
