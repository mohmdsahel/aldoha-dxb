// Wordmarks for the authorised dealer brands (DEPO, NEW-CK, FITT, UNCLE, WINBO,
// EAGLE EYES, MAXLINER) drawn with type in each brand's own colour. The site
// never ships an invented or distorted logo — drop the official artwork in here
// as an <img> once it is supplied.
const wordmarks: Record<string, string> = {
  DEPO: "text-3xl font-extrabold italic tracking-tight text-emerald-600",
  "NEW-CK": "text-3xl font-extrabold tracking-tight text-navy",
  FITT: "text-4xl font-black tracking-tight text-primary",
  UNCLE: "text-3xl font-extrabold tracking-wide text-primary",
  WINBO: "border-2 border-primary px-3 py-1 text-2xl font-extrabold tracking-[0.18em] text-primary",
  "EAGLE EYES": "text-xl font-bold tracking-[0.22em] text-navy",
  MAXLINER: "text-2xl font-bold tracking-[0.14em] text-navy",
};

const fallback = "text-2xl font-bold tracking-[0.12em] text-navy";

export function BrandLogo({ name, className }: { name: string; className?: string }) {
  return (
    <span
      className={`inline-flex items-center justify-center font-display uppercase transition-transform duration-300 hover:scale-105 ${
        wordmarks[name] ?? fallback
      } ${className ?? ""}`}
    >
      {name}
    </span>
  );
}
