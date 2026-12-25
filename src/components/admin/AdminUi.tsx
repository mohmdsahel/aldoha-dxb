import type { ReactNode } from "react";

export const inputClass =
  "w-full border border-input bg-background px-3 py-2 text-sm outline-none focus:border-primary";

export const formatAed = (minor: number) =>
  `AED ${(minor / 100).toLocaleString("en-AE", { maximumFractionDigits: 2 })}`;

export function AdminError({ message }: { message: string }) {
  return (
    <div className="border border-destructive/40 bg-destructive/5 p-5 text-sm text-destructive">
      {message}
    </div>
  );
}

export function Panel({
  title,
  subtitle,
  actions,
  children,
}: {
  title: string;
  subtitle?: string;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="border border-border bg-background">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-5 py-4">
        <div>
          <h2 className="font-display text-xl font-semibold uppercase text-navy">{title}</h2>
          {subtitle && <p className="mt-0.5 text-xs text-muted-foreground">{subtitle}</p>}
        </div>
        {actions}
      </header>
      <div className="p-5">{children}</div>
    </section>
  );
}

export function StatusPill({ status }: { status: string }) {
  const tone = ["paid", "fulfilled", "succeeded", "active", "received", "refunded"].includes(status)
    ? "bg-primary/15 text-navy"
    : ["failed", "expired", "cancelled", "rejected", "suspended", "block", "lost"].includes(status)
      ? "bg-destructive/10 text-destructive"
      : [
            "pending",
            "requested",
            "approved",
            "review",
            "disputed",
            "partially_refunded",
            "partially_fulfilled",
            "shipped",
          ].includes(status)
        ? "bg-navy/10 text-navy"
        : "bg-secondary text-muted-foreground";
  return (
    <span
      className={`inline-block px-2 py-0.5 text-[0.62rem] font-semibold uppercase tracking-[0.1em] ${tone}`}
    >
      {status.replace(/_/g, " ")}
    </span>
  );
}

export const tableClass = "w-full border-collapse text-left text-sm";
export const thClass =
  "border-b border-border px-3 py-2 text-[0.65rem] font-semibold uppercase tracking-[0.12em] text-muted-foreground";
export const tdClass = "border-b border-border/60 px-3 py-2.5 align-top";
