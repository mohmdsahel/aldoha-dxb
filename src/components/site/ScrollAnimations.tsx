import { animate, inView, useReducedMotion } from "framer-motion";
import { useEffect, useRef, type ReactNode } from "react";

export function ScrollAnimations({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLElement>(null);
  const reduced = useReducedMotion();

  useEffect(() => {
    const main = ref.current;
    if (!main || reduced) return;
    const sections = Array.from(main.children).filter(
      (element): element is HTMLElement => element instanceof HTMLElement,
    );
    const animations: ReturnType<typeof animate>[] = [];
    const cleanups = sections.map((section) => {
      section.style.opacity = "0";
      section.style.transform = "translateY(24px)";
      return inView(
        section,
        () => {
          animations.push(
            animate(section, { opacity: 1, y: 0 }, { duration: 0.65, ease: [0.22, 1, 0.36, 1] }),
          );
        },
        { margin: "0px 0px -40px 0px" },
      );
    });
    return () => {
      cleanups.forEach((stop) => stop());
      animations.forEach((animation) => animation.stop());
      sections.forEach((section) => {
        section.style.opacity = "";
        section.style.transform = "";
      });
    };
    // Reveal on mount only. `children` changes identity on every render, so
    // depending on it re-ran this effect (and re-hid the page) on every state
    // update — e.g. typing in a form or clicking a cart quantity button.
  }, [reduced]);

  return <main ref={ref}>{children}</main>;
}
