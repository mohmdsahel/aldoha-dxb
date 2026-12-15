import { createFileRoute } from "@tanstack/react-router";
import { useState, type FormEvent } from "react";
import { Globe, Mail, MessageCircle, Phone } from "lucide-react";
import { PageHeader, SiteLayout } from "@/components/site/SiteLayout";
import {
  EMAIL,
  PHONE,
  PHONE_HREF,
  SHOP_PHONE,
  SHOP_PHONE_HREF,
  WEBSITE,
  WHATSAPP_1,
  WHATSAPP_2,
  pageBanners,
} from "@/lib/site-data";

export const Route = createFileRoute("/contact")({
  head: () => ({
    meta: [
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
      { title: "Contact Al Doha General Trading | Call, WhatsApp, Enquire" },
      {
        name: "description",
        content:
          "Call +971 4 271 1444, WhatsApp or send a trade accessories enquiry to Al Doha General Trading in Deira, Dubai.",
      },
      { property: "og:title", content: "Contact Al Doha General Trading" },
      {
        property: "og:description",
        content: "Fast answers, real people. Call, WhatsApp or send a trade enquiry.",
      },
    ],
  }),
  component: Contact,
});

const lines = [
  { icon: Phone, label: "Office telephone", value: PHONE, href: PHONE_HREF },
  { icon: Phone, label: "Shop telephone", value: SHOP_PHONE, href: SHOP_PHONE_HREF },
  {
    icon: MessageCircle,
    label: "WhatsApp support",
    value: WHATSAPP_1.label,
    href: WHATSAPP_1.href,
  },
  {
    icon: MessageCircle,
    label: "WhatsApp support",
    value: WHATSAPP_2.label,
    href: WHATSAPP_2.href,
  },
  { icon: Mail, label: "Email", value: EMAIL, href: `mailto:${EMAIL}` },
  { icon: Globe, label: "Website", value: WEBSITE, href: `https://${WEBSITE}` },
];

const field =
  "w-full border border-input bg-background px-4 py-3 text-sm outline-none focus:border-primary";

function Contact() {
  const [form, setForm] = useState({ name: "", phone: "", part: "" });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const text = `Hello Al Doha, I'm ${form.name} (${form.phone}). I'm looking for: ${form.part}`;
    window.open(`${WHATSAPP_1.href}?text=${encodeURIComponent(text)}`, "_blank");
  };

  return (
    <SiteLayout>
      <PageHeader
        eyebrow="Contact / 05"
        title="Let's talk parts."
        image={pageBanners.contact}
        imageAlt="Al Doha automotive trade office and parts counter in Dubai"
      >
        Call, WhatsApp or send a trade enquiry — our team is ready to help.
      </PageHeader>
      <section className="container-site grid gap-14 py-20 md:grid-cols-2">
        <div>
          <p className="eyebrow">Direct lines</p>
          <h2 className="mt-4 text-5xl font-semibold text-navy">
            Fast answers. <span className="text-primary">Real people.</span>
          </h2>
          <ul className="mt-8 divide-y divide-border border-y border-border">
            {lines.map((l) => (
              <li key={l.value}>
                <a href={l.href} className="group flex items-center gap-4 py-5">
                  <l.icon size={20} className="text-primary" />
                  <span>
                    <span className="block text-xs uppercase tracking-[0.12em] text-muted-foreground">
                      {l.label}
                    </span>
                    <span className="text-lg font-semibold group-hover:text-primary">
                      {l.value}
                    </span>
                  </span>
                </a>
              </li>
            ))}
          </ul>
          <p className="mt-6 text-xs uppercase tracking-[0.12em] text-muted-foreground">
            Mailing address
          </p>
          <p className="font-semibold">P.O. Box 25087, Dubai, UAE</p>
        </div>
        <form onSubmit={submit} className="space-y-4 border-t-2 border-primary bg-secondary p-8">
          <p className="eyebrow">B2B accessories enquiry</p>
          <h3 className="text-4xl font-semibold text-navy">What can we help you find?</h3>
          <input
            required
            className={field}
            placeholder="Your name"
            value={form.name}
            onChange={(e) => setForm({ ...form, name: e.target.value })}
          />
          <input
            required
            className={field}
            placeholder="Phone / WhatsApp"
            value={form.phone}
            onChange={(e) => setForm({ ...form, phone: e.target.value })}
          />
          <textarea
            required
            rows={4}
            className={field}
            placeholder="Vehicle & accessories needed"
            value={form.part}
            onChange={(e) => setForm({ ...form, part: e.target.value })}
          />
          <button type="submit" className="btn-brand">
            Send enquiry
          </button>
          <p className="text-xs text-muted-foreground">
            Your enquiry opens in WhatsApp so our team can reply straight away.
          </p>
        </form>
      </section>
    </SiteLayout>
  );
}
