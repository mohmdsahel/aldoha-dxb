export function Logo({ className = "" }: { className?: string }) {
  return (
    <span
      className={`inline-flex flex-col items-center justify-center border-2 border-navy px-4 py-1.5 leading-none ${className}`}
    >
      <span className="font-display text-xl font-bold uppercase tracking-wider text-navy">
        Al Doha
      </span>
      <span className="font-display text-xs font-semibold uppercase tracking-[0.3em] text-primary">
        4×4 Acc
      </span>
    </span>
  );
}
