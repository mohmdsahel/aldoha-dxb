// Adapted from React Bits Aurora (MIT):
// https://github.com/DavidHDev/react-bits/blob/main/src/ts-tailwind/Backgrounds/Aurora/Aurora.tsx
// Reimplemented in pure CSS so the ambience renders without JavaScript and is
// switched off for reduced-motion users (see the .aurora-blob / .animated-grid
// rules in styles.css). Drop it inside a `relative isolate overflow-hidden`
// parent and it sits behind the content.
export function Aurora({
  className,
  tone = "dark",
}: {
  className?: string;
  /** `light` for pale grey sections, `dark` for navy sections. */
  tone?: "dark" | "light";
}) {
  const tints =
    tone === "light"
      ? ["bg-navy/40", "bg-navy/10", "bg-primary/25"]
      : ["bg-navy/45", "bg-primary/30", "bg-navy-foreground/15"];

  return (
    <div
      className={`pointer-events-none absolute inset-0 overflow-hidden ${className ?? ""}`}
      aria-hidden="true"
    >
      <div className={`aurora-blob -left-32 -top-32 h-[28rem] w-[28rem] ${tints[0]}`} />
      <div
        className={`aurora-blob -right-24 top-1/4 h-[24rem] w-[24rem] ${tints[1]}`}
        style={{ animationDelay: "-7s" }}
      />
      <div
        className={`aurora-blob -bottom-40 left-1/3 h-[26rem] w-[26rem] ${tints[2]}`}
        style={{ animationDelay: "-13s" }}
      />
    </div>
  );
}

/** Slow-panning hairline grid for light sections — pairs with a gradient mask. */
export function AnimatedGrid({ className }: { className?: string }) {
  return (
    <div
      className={`animated-grid pointer-events-none absolute inset-0 opacity-[0.16] [mask-image:radial-gradient(75%_65%_at_50%_45%,black,transparent)] ${className ?? ""}`}
      aria-hidden="true"
    />
  );
}
