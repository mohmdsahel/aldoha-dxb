import { Link } from "@tanstack/react-router";
import { useEffect, useState, type ReactNode } from "react";
import { Heart, Mail, Menu, MessageCircle, Phone, ShieldCheck, ShoppingCart, UserRound, X } from "lucide-react";
import { Logo } from "./Logo";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { Button } from "@/components/ui/button";
import { ScrollAnimations } from "./ScrollAnimations";
import { SplitText } from "@/components/react-bits/SplitText";
import { Aurora } from "@/components/react-bits/Aurora";
import { SearchBar } from "./SearchBar";
import { getCurrentUser } from "@/lib/auth";
import type { SessionUser } from "@/lib/auth.server";
import { isStaffRole } from "@/lib/rbac";
import {
  EMAIL,
  PHONE,
  PHONE_HREF,
  SHOP_PHONE,
  SHOP_PHONE_HREF,
  WHATSAPP_1,
  WHATSAPP_2,
} from "@/lib/site-data";
import { useCart } from "@/lib/cart";
import { useFavourites } from "@/lib/favourites";
import { Logofill } from "./Logofill";

const nav = [
  { to: "/about", label: "About" },
  { to: "/products", label: "Products" },
  { to: "/trade", label: "Trade" },
  { to: "/branches", label: "Branches" },
  { to: "/contact", label: "Contact" },
] as const;

function CartButton() {
  const { count, ready } = useCart();
  return (
    <Link
      to="/cart"
      aria-label="View cart"
      className="relative inline-flex h-9 w-9 items-center justify-center text-foreground transition-colors hover:text-primary"
    >
      <ShoppingCart size={20} />
      {ready && count > 0 && (
        <span className="absolute -right-1 -top-1 flex h-5 min-w-5 items-center justify-center bg-primary px-1 text-[0.65rem] font-semibold text-primary-foreground">
          {count > 99 ? "99+" : count}
        </span>
      )}
    </Link>
  );
}

function FavouritesButton() {
  const { count, ready } = useFavourites();
  return (
    <Link
      to="/favourites"
      aria-label="View favourites"
      className="relative inline-flex h-9 w-9 items-center justify-center text-foreground transition-colors hover:text-primary"
    >
      <Heart size={20} />
      {ready && count > 0 && (
        <span className="absolute -right-1 -top-1 flex h-5 min-w-5 items-center justify-center bg-primary px-1 text-[0.65rem] font-semibold text-primary-foreground">
          {count > 99 ? "99+" : count}
        </span>
      )}
    </Link>
  );
}

export function SiteLayout({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const [user, setUser] = useState<SessionUser | null>(null);
  const reduced = useReducedMotion();

  useEffect(() => {
    let active = true;
    getCurrentUser()
      .then((session) => {
        if (active) setUser(session);
      })
      .catch(() => {
        // Session lookup is non-critical for public pages.
      });
    return () => {
      active = false;
    };
  }, []);

  const staff = user !== null && isStaffRole(user.role);
  return (
    <div className="min-h-screen bg-background text-foreground">
      <div className="bg-navy text-navy-foreground print:hidden">
        <div className="container-site flex items-center justify-between py-2 text-[0.65rem] font-semibold uppercase tracking-[0.15em]">
          <span className="hidden opacity-70 sm:block">
            UAE's 4x4 accessories & styling network
          </span>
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

      <header className="sticky top-0 z-40 border-b border-border bg-background/70 backdrop-blur print:hidden">
        <div className="container-site flex items-center justify-between py-2">
          <Link to="/" aria-label="Al Doha General Trading home" onClick={() => setOpen(false)}>
            <Logo />
          </Link>
          <nav className="hidden items-center gap-5 text-sm font-medium md:flex xl:gap-7">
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
          </nav>
          <div className="flex items-center gap-1">
            <SearchBar />
            <Link
              to={user ? "/account" : "/login"}
              aria-label={user ? "My account" : "Sign in"}
              title={user ? `My account (${user.email})` : "Sign in"}
              className="relative inline-flex h-9 w-9 items-center justify-center text-foreground transition-colors hover:text-primary"
            >
              <UserRound size={20} />
            </Link>
            {staff && (
              <Link
                to="/admin"
                aria-label="Staff admin"
                title="Staff admin"
                className="relative hidden h-9 w-9 items-center justify-center text-foreground transition-colors hover:text-primary sm:inline-flex"
              >
                <ShieldCheck size={20} />
              </Link>
            )}
            <FavouritesButton />
            <CartButton />
            <Button
              variant="ghost"
              size="icon"
              className="md:hidden"
              aria-label="Toggle menu"
              onClick={() => setOpen((v) => !v)}
            >
              {open ? <X /> : <Menu />}
            </Button>
          </div>
        </div>
        <AnimatePresence>
          {open && (
            <motion.nav
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: "auto" }}
              exit={{ opacity: 0, height: 0 }}
              transition={{ duration: reduced ? 0 : 0.25 }}
              className="container-site flex flex-col gap-1 overflow-hidden border-t border-border pb-4 md:hidden"
            >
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
              <Link
                to="/favourites"
                onClick={() => setOpen(false)}
                className="flex items-center gap-2 py-3 text-sm font-medium"
              >
                <Heart size={16} /> Favourites
              </Link>
              <Link
                to="/cart"
                onClick={() => setOpen(false)}
                className="flex items-center gap-2 py-3 text-sm font-medium"
              >
                <ShoppingCart size={16} /> Cart
              </Link>
              <Link
                to={user ? "/account" : "/login"}
                onClick={() => setOpen(false)}
                className="flex items-center gap-2 py-3 text-sm font-medium"
              >
                <UserRound size={16} /> {user ? "My account" : "Sign in"}
              </Link>
              {staff && (
                <Link
                  to="/admin"
                  onClick={() => setOpen(false)}
                  className="flex items-center gap-2 py-3 text-sm font-medium"
                >
                  <ShieldCheck size={16} /> Staff admin
                </Link>
              )}
            </motion.nav>
          )}
        </AnimatePresence>
      </header>

      <ScrollAnimations>{children}</ScrollAnimations>

      <footer className=" bg-secondary-foreground text-navy-foreground print:hidden">
        <div className="container-site grid gap-10 py-14 md:grid-cols-3">
          <div>
            <Logofill />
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
              <li>
                <Link to="/favourites" className="hover:text-primary">
                  Favourites
                </Link>
              </li>
              <li>
                <Link to="/account" className="hover:text-primary">
                  My account
                </Link>
              </li>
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

      <motion.div
        initial={false}
        animate={{ y: 0 }}
        className="fixed bottom-4 right-4 z-50 flex flex-col gap-2 sm:flex-row print:hidden"
      >
        <motion.div {...(reduced ? {} : { whileHover: { y: -4 }, whileTap: { scale: 0.97 } })}>
          <Button asChild className="h-auto rounded-none p-0">
            <a
              href={PHONE_HREF}
              className="inline-flex items-center gap-2 bg-secondary-foreground opacity-90 px-4 py-3 text-xs font-semibold uppercase tracking-wider text-whatsapp-foreground shadow-lg"
            >
              <Phone size={16} /> Call us
            </a>
          </Button>
        </motion.div>
        <motion.div {...(reduced ? {} : { whileHover: { y: -4 }, whileTap: { scale: 0.97 } })}>
          <Button asChild className="h-auto rounded-none p-0">
            <a
              href={WHATSAPP_1.href}
              className="inline-flex items-center gap-2 bg-whatsapp opacity-90 px-4 py-3 text-xs font-semibold uppercase tracking-wider text-whatsapp-foreground shadow-lg"
            >
              <MessageCircle size={16} /> WhatsApp us
            </a>
          </Button>
        </motion.div>
      </motion.div>
    </div>
  );
}

export function PageHeader({
  eyebrow,
  title,
  children,
  image,
  imageAlt,
}: {
  eyebrow: string;
  title: ReactNode;
  children?: ReactNode;
  /** Wide banner artwork; the navy veil keeps the title readable over it. */
  image?: string;
  imageAlt?: string;
}) {
  return (
    <section className="relative isolate overflow-hidden bg-navy text-navy-foreground">
      {image && (
        <img
          src={image}
          alt={imageAlt ?? ""}
          className="banner-image absolute inset-0 -z-10 h-full w-full object-cover opacity-45"
        />
      )}
      <div className="banner-grid absolute inset-0 -z-10 opacity-[0.06]" aria-hidden="true" />
      <div
        className="absolute inset-0 -z-10 bg-gradient-to-r from-navy via-navy/85 to-navy/45"
        aria-hidden="true"
      />
      <div
        className="absolute inset-0 -z-10 bg-gradient-to-t from-navy via-navy/10 to-navy/70"
        aria-hidden="true"
      />
      {/* Last of the -z-10 layers so the drifting light sits above the navy veil. */}
      <Aurora className="-z-10" />
      <div className="container-site relative py-16 md:py-24">
        <div className="rise-in flex items-center gap-3">
          <span className="h-px w-10 bg-primary" aria-hidden="true" />
          <p className="eyebrow">{eyebrow}</p>
        </div>
        {typeof title === "string" ? (
          <SplitText
            as="h1"
            text={title}
            delay={0.08}
            className="mt-5 text-5xl font-bold md:text-7xl"
          />
        ) : (
          <h1 className="rise-in mt-5 text-5xl font-bold md:text-7xl">{title}</h1>
        )}
        {children && (
          <p
            className="rise-in mt-6 max-w-2xl text-lg text-navy-foreground/80"
            style={{ animationDelay: "0.25s" }}
          >
            {children}
          </p>
        )}
      </div>
      <div
        className="absolute inset-x-0 bottom-0 h-px bg-gradient-to-r from-transparent via-primary to-transparent"
        aria-hidden="true"
      />
    </section>
  );
}
