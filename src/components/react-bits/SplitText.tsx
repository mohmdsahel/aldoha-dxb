// Adapted from React Bits Split Text (MIT):
// https://github.com/DavidHDev/react-bits/blob/main/src/ts-tailwind/TextAnimations/SplitText/SplitText.tsx
// Reimplemented as a CSS-driven reveal: it animates without JavaScript, renders
// real text for SEO/screen readers, and is disabled for reduced-motion users.
import { Fragment } from "react";

type SplitTextProps = {
  text: string;
  as?: "h1" | "h2" | "h3" | "p" | "span";
  className?: string;
  /** Seconds before the first word starts. */
  delay?: number;
  /** Seconds between each word. */
  stagger?: number;
};

export function SplitText({
  text,
  as: Tag = "h1",
  className,
  delay = 0,
  stagger = 0.05,
}: SplitTextProps) {
  const words = text.split(" ").filter(Boolean);
  return (
    <Tag className={className}>
      {words.map((word, index) => (
        <Fragment key={`${word}-${index}`}>
          <span
            className="reveal-word"
            style={{ animationDelay: `${(delay + index * stagger).toFixed(2)}s` }}
          >
            {word}
          </span>
          {index < words.length - 1 ? " " : null}
        </Fragment>
      ))}
    </Tag>
  );
}
