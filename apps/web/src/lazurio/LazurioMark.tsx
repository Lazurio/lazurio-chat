import { useId } from "react";

import { cn } from "~/lib/utils";

/** The stone's four faces, each lit from its own side. */
const FACES = [
  {
    light: { x1: 0.15, y1: 0, x2: 0.85, y2: 1 },
    from: "#d2ddfd",
    to: "#a8b9fb",
    shape:
      "M44,34 L44.56,26.97 L43.89,20.18 L41.99,13.62 L38.86,7.3 L32.36,12.98 L15.49,24.86 L12.91,27.26 L11.98,29.28 L10.96,32.46 L10.33,36.86 L10.33,57.6 L11.08,62.79 L13.38,68.93 L22.72,61.68 L30.94,53.44 L38.04,44.22 Z",
  },
  {
    light: { x1: 0, y1: 0.15, x2: 1, y2: 0.85 },
    from: "#7083f7",
    to: "#3a48ef",
    shape:
      "M44,34 L38.04,44.22 L30.94,53.44 L22.72,61.68 L13.38,68.93 L15.43,72.28 L18.88,76.24 L31.88,85.78 L37.4,88.53 L43.5,89.48 L47,85.21 L49.58,80.54 L51.25,75.47 L52,70 L47.44,61.57 L44.58,52.76 L43.44,43.57 Z",
  },
  {
    light: { x1: 0.85, y1: 0.05, x2: 0.15, y2: 0.95 },
    from: "#0d12db",
    to: "#0b0eb4",
    shape:
      "M52,70 L62.84,65.58 L72.58,59.64 L81.22,52.18 L88.75,43.21 L85.98,37.65 L68.2,12.54 L64.69,9.17 L61.14,7.23 L56.42,6.08 L45.55,6.05 L38.86,7.3 L41.99,13.62 L43.89,20.18 L44.56,26.97 L44,34 L43.44,43.57 L44.58,52.76 L47.44,61.57 Z",
  },
  {
    light: { x1: 0.25, y1: 0, x2: 0.75, y2: 1 },
    from: "#0b0e91",
    to: "#0c0c53",
    shape:
      "M52,70 L51.25,75.47 L49.58,80.54 L47,85.21 L43.5,89.48 L47.27,87.83 L50.72,85.77 L81.9,63.47 L88.31,60.61 L89.19,58.4 L89.69,55.48 L89.66,48.11 L88.75,43.21 L81.22,52.18 L72.58,59.64 L62.84,65.58 Z",
  },
] as const;

/** Lazurio's own mark. Decorative: whatever it stands by says the name. */
export function LazurioMark({ className }: { readonly className?: string }) {
  const id = useId();
  return (
    <svg
      aria-hidden="true"
      viewBox="-0.02 -2.25 100 100"
      className={cn("shrink-0", className)}
      data-lazurio-mark
    >
      {FACES.map(({ light, from, to, shape }, face) => (
        <g key={from}>
          <linearGradient id={`${id}-${face}`} {...light}>
            <stop offset="0" stopColor={from} />
            <stop offset="1" stopColor={to} />
          </linearGradient>
          <path d={shape} fill={`url(#${id}-${face})`} />
        </g>
      ))}
    </svg>
  );
}
