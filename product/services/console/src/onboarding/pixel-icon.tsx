/* The website's pixel icons (pixelarticons, MIT), the few the console uses.
   Copied from website/src/components/design/pixel-icons.generated.ts. */
const PIXEL_ICONS = {
  sun: "M11 2h2v1h-2zM11 3h2v1h-2zM11 4h2v1h-2zM5 5h2v1h-2zM17 5h2v1h-2zM5 6h2v1h-2zM17 6h2v1h-2zM9 7h6v1h-6zM9 8h6v1h-6zM7 9h2v1h-2zM15 9h2v1h-2zM7 10h2v1h-2zM15 10h2v1h-2zM2 11h3v1h-3zM7 11h2v1h-2zM15 11h2v1h-2zM19 11h3v1h-3zM2 12h3v1h-3zM7 12h2v1h-2zM15 12h2v1h-2zM19 12h3v1h-3zM7 13h2v1h-2zM15 13h2v1h-2zM7 14h2v1h-2zM15 14h2v1h-2zM9 15h6v1h-6zM9 16h6v1h-6zM5 17h2v1h-2zM17 17h2v1h-2zM5 18h2v1h-2zM17 18h2v1h-2zM11 19h2v1h-2zM11 20h2v1h-2zM11 21h2v1h-2z",
  moon: "M6 2h8v1h-8zM6 3h8v1h-8zM4 4h2v1h-2zM10 4h2v1h-2zM4 5h2v1h-2zM10 5h2v1h-2zM2 6h2v1h-2zM8 6h2v1h-2zM2 7h2v1h-2zM8 7h2v1h-2zM2 8h2v1h-2zM8 8h2v1h-2zM2 9h2v1h-2zM8 9h2v1h-2zM2 10h2v1h-2zM8 10h2v1h-2zM20 10h2v1h-2zM2 11h2v1h-2zM8 11h2v1h-2zM20 11h2v1h-2zM2 12h2v1h-2zM10 12h2v1h-2zM18 12h4v1h-4zM2 13h2v1h-2zM10 13h2v1h-2zM18 13h4v1h-4zM2 14h2v1h-2zM12 14h6v1h-6zM20 14h2v1h-2zM2 15h2v1h-2zM12 15h6v1h-6zM20 15h2v1h-2zM4 16h2v1h-2zM20 16h2v1h-2zM4 17h2v1h-2zM20 17h2v1h-2zM6 18h2v1h-2zM18 18h2v1h-2zM6 19h2v1h-2zM18 19h2v1h-2zM8 20h10v1h-10zM8 21h10v1h-10z",
  copy: "M4 2h12v1h-12zM4 3h12v1h-12zM2 4h2v1h-2zM16 4h2v1h-2zM2 5h2v1h-2zM16 5h2v1h-2zM2 6h2v1h-2zM8 6h12v1h-12zM2 7h2v1h-2zM8 7h12v1h-12zM2 8h2v1h-2zM6 8h2v1h-2zM20 8h2v1h-2zM2 9h2v1h-2zM6 9h2v1h-2zM20 9h2v1h-2zM2 10h2v1h-2zM6 10h2v1h-2zM20 10h2v1h-2zM2 11h2v1h-2zM6 11h2v1h-2zM20 11h2v1h-2zM2 12h2v1h-2zM6 12h2v1h-2zM20 12h2v1h-2zM2 13h2v1h-2zM6 13h2v1h-2zM20 13h2v1h-2zM2 14h2v1h-2zM6 14h2v1h-2zM20 14h2v1h-2zM2 15h2v1h-2zM6 15h2v1h-2zM20 15h2v1h-2zM4 16h4v1h-4zM20 16h2v1h-2zM4 17h4v1h-4zM20 17h2v1h-2zM6 18h2v1h-2zM20 18h2v1h-2zM6 19h2v1h-2zM20 19h2v1h-2zM8 20h12v1h-12zM8 21h12v1h-12z",
  check:
    "M18 6h2v1h-2zM18 7h2v1h-2zM16 8h2v1h-2zM16 9h2v1h-2zM14 10h2v1h-2zM14 11h2v1h-2zM4 12h2v1h-2zM12 12h2v1h-2zM4 13h2v1h-2zM12 13h2v1h-2zM6 14h2v1h-2zM10 14h2v1h-2zM6 15h2v1h-2zM10 15h2v1h-2zM8 16h2v1h-2zM8 17h2v1h-2z",
  "arrow-left":
    "M10 5h2v1h-2zM10 6h2v1h-2zM8 7h4v1h-4zM8 8h4v1h-4zM6 9h6v1h-6zM6 10h6v1h-6zM4 11h16v1h-16zM4 12h16v1h-16zM6 13h6v1h-6zM6 14h6v1h-6zM8 15h4v1h-4zM8 16h4v1h-4zM10 17h2v1h-2zM10 18h2v1h-2z",
  /* Not a pixelarticon: a ring half filled, for the step in progress. */
  progress:
    "M6 2h12v2h-12zM4 4h4v2h-4zM16 4h4v2h-4zM2 6h4v2h-4zM12 6h4v2h-4zM18 6h4v2h-4zM2 8h2v2h-2zM12 8h6v2h-6zM20 8h2v2h-2zM2 10h2v2h-2zM12 10h6v2h-6zM20 10h2v2h-2zM2 12h2v2h-2zM12 12h6v2h-6zM20 12h2v2h-2zM2 14h2v2h-2zM12 14h6v2h-6zM20 14h2v2h-2zM2 16h4v2h-4zM12 16h4v2h-4zM18 16h4v2h-4zM4 18h4v2h-4zM16 18h4v2h-4zM6 20h12v2h-12z",
  /* The same ring, empty, for a step still to come. */
  ring: "M6 2h12v2h-12zM4 4h4v2h-4zM16 4h4v2h-4zM2 6h4v2h-4zM18 6h4v2h-4zM2 8h2v2h-2zM20 8h2v2h-2zM2 10h2v2h-2zM20 10h2v2h-2zM2 12h2v2h-2zM20 12h2v2h-2zM2 14h2v2h-2zM20 14h2v2h-2zM2 16h4v2h-4zM18 16h4v2h-4zM4 18h4v2h-4zM16 18h4v2h-4zM6 20h12v2h-12z",
} as const;

export type PixelIconName = keyof typeof PIXEL_ICONS;

export const PixelIcon = ({
  name,
  className = "pixel-icon",
}: {
  name: PixelIconName;
  className?: string;
}) => (
  <svg
    aria-hidden
    className={className}
    fill="currentColor"
    shapeRendering="crispEdges"
    viewBox="0 0 24 24"
  >
    <path d={PIXEL_ICONS[name]} />
  </svg>
);
