import type { ReactNode } from "react";

import styles from "./phone.module.css";

// Shapes from Iconoir (icons/LICENSE.txt), drawn as glass the way the Platform draws its tiles.
const ice = { fill: "var(--ice, inherit)" };
const SHAPES = {
  usage: (
    <>
      <rect x="2" y="11" width="5.6" height="11" rx="2.1" />
      <rect x="9.2" y="2" width="5.6" height="20" rx="2.1" style={ice} />
      <rect x="16.4" y="7" width="5.6" height="15" rx="2.1" />
    </>
  ),
  devices: <rect x="1.3" y="1.5" width="21.4" height="17.1" rx="3.9" />,
  approvals: <circle cx="12" cy="11.8" r="10.7" />,
  environment: (
    <>
      <rect x="1.3" y="2" width="21.4" height="8.6" rx="2.1" style={ice} />
      <rect x="1.3" y="13.1" width="21.4" height="8.6" rx="2.1" />
    </>
  ),
  settings: (
    <path d="M19.62 10.4 18.52 7.74 20 6 18 4 16.26 5.48 13.56 4.37 12.94 2H11L10.35 4.4 7.7 5.52 6 4 4 6 5.45 7.79 4.37 10.45 2 11V13L4.4 13.66 5.52 16.3 4 18 6 20 7.79 18.54 10.4 19.61 11 22H13L13.6 19.61 16.26 18.52 18 20 20 18 18.52 16.25 19.61 13.6 22 13V11Z" />
  ),
};
export type TileIconName = keyof typeof SHAPES;

const DETAILS: Partial<Record<TileIconName, ReactNode>> = {
  devices: (
    <>
      <path d="M6.7 8.6Q12 4 17.3 8.6M9.3 11.1Q12 8.8 14.7 11.1M12 13.95h.01" />
      <path d="M7 22H17" className={styles.stand} />
    </>
  ),
  approvals: <path d="M6.7 11.6l3.8 3.8 7.1-7.1" />,
  environment: <path d="M5.3 6.3h.01M15 6.3h4M5.3 17.4h.01M15 17.4h4" />,
  settings: (
    <>
      <circle cx="12" cy="12" r="5.4" fill="url(#lazurio-frost)" stroke="none" />
      <circle cx="12" cy="12" r="3.6" fill="var(--phone-tile)" stroke="none" />
    </>
  ),
};

export function TileIcon({ name }: { readonly name: TileIconName }) {
  const shape = SHAPES[name];
  return (
    <svg aria-hidden viewBox="0 0 24 24" className={styles.tileIcon} data-icon={name}>
      <g fill="url(#lazurio-rim)" transform="translate(0 1.4)">
        {shape}
      </g>
      <g fill="url(#lazurio-glaze)" className={styles.front}>
        {shape}
      </g>
      <g fill="none" stroke="url(#lazurio-shine)" strokeWidth="0.5">
        {shape}
      </g>
      <g fill="none" className={styles.engraving}>
        {DETAILS[name]}
      </g>
    </svg>
  );
}

/** The gradients that the icons share. The page needs them once. */
export function TilePaints() {
  return (
    <svg aria-hidden width="0" height="0" className={styles.paints}>
      <defs>
        <linearGradient id="lazurio-glaze" x1=".15" x2=".42" y2="1" className={styles.glaze}>
          <stop />
          <stop offset=".33" />
          <stop offset=".67" />
          <stop offset="1" />
        </linearGradient>
        <linearGradient id="lazurio-frost" x1=".15" x2=".7" y2="1" className={styles.frost}>
          <stop />
          <stop offset=".5" />
          <stop offset="1" />
        </linearGradient>
        <linearGradient id="lazurio-rim" x1=".15" x2="1" y2=".2" className={styles.rim}>
          <stop />
          <stop offset=".33" />
          <stop offset=".67" />
          <stop offset="1" />
        </linearGradient>
        <linearGradient id="lazurio-shine" x1=".15" x2=".36" y2="1" className={styles.shine}>
          <stop />
          <stop offset="1" stopOpacity="0" />
        </linearGradient>
      </defs>
    </svg>
  );
}
