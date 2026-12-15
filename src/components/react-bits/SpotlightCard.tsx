// Adapted from React Bits Spotlight Card (MIT):
// https://github.com/DavidHDev/react-bits/blob/main/src/ts-tailwind/Components/SpotlightCard/SpotlightCard.tsx
// Reimplemented so the glow follows the pointer through CSS custom properties
// written straight from the mouse handler — no React re-render per movement.
import { useRef, type MouseEvent, type ReactNode } from "react";

export function SpotlightCard({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);

  const track = (event: MouseEvent<HTMLDivElement>) => {
    const node = ref.current;
    if (!node) return;
    const rect = node.getBoundingClientRect();
    node.style.setProperty("--spot-x", `${event.clientX - rect.left}px`);
    node.style.setProperty("--spot-y", `${event.clientY - rect.top}px`);
  };

  return (
    <div ref={ref} onMouseMove={track} className={`spotlight ${className ?? ""}`}>
      {children}
    </div>
  );
}
