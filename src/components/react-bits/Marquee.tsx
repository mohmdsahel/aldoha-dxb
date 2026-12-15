// Adapted from React Bits Marquee (MIT):
// https://github.com/DavidHDev/react-bits/blob/main/src/ts-tailwind/Animations/Marquee/Marquee.tsx
// Reimplemented as a CSS keyframe loop: the ribbon scrolls without JavaScript,
// pauses on hover, and stops for reduced-motion users. The repeated copy is
// hidden from assistive tech so the list is announced only once.
export function Marquee({ items, className }: { items: string[]; className?: string }) {
  return (
    <div className={`marquee-mask overflow-hidden ${className ?? ""}`}>
      <div className="marquee-track">
        <MarqueeRow items={items} />
        <MarqueeRow items={items} ariaHidden />
      </div>
    </div>
  );
}

function MarqueeRow({ items, ariaHidden = false }: { items: string[]; ariaHidden?: boolean }) {
  return (
    <ul className="flex shrink-0" aria-hidden={ariaHidden}>
      {items.map((item, index) => (
        <li
          key={`${item}-${index}`}
          className="flex items-center gap-4 whitespace-nowrap px-6 text-sm font-semibold uppercase tracking-[0.15em]"
        >
          <span className="h-1.5 w-1.5 rotate-45 bg-primary" aria-hidden="true" />
          {item}
        </li>
      ))}
    </ul>
  );
}
