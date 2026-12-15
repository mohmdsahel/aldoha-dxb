// Adapted from React Bits CountUp (MIT):
// https://github.com/DavidHDev/react-bits/blob/main/src/ts-tailwind/TextAnimations/CountUp/CountUp.tsx
// Adds a readable SSR fallback and reduced-motion support.
import { useInView, useMotionValue, useReducedMotion, useSpring } from "motion/react";
import { useEffect, useRef } from "react";

export function CountUp({
  to,
  suffix = "",
  digits = 1,
}: {
  to: number;
  suffix?: string;
  digits?: number;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  const value = useMotionValue(0);
  const spring = useSpring(value, { damping: 40, stiffness: 70 });
  const visible = useInView(ref, { once: true });
  const reduced = useReducedMotion();
  const format = (n: number) => `${Math.round(n).toString().padStart(digits, "0")}${suffix}`;

  useEffect(() => {
    if (reduced || !visible) return;
    value.set(to);
    return spring.on("change", (latest) => {
      if (ref.current)
        ref.current.textContent = `${Math.round(latest).toString().padStart(digits, "0")}${suffix}`;
    });
  }, [visible, reduced, value, spring, to, digits, suffix]);

  return (
    <span className="inline-block min-w-[3ch] tabular-nums" aria-label={format(to)}>
      <span ref={ref} aria-hidden="true">
        {format(to)}
      </span>
    </span>
  );
}
