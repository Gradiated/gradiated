/* The website's button arrow: a chevron whose shaft grows on hover. */
export const PixelArrow = () => (
  <svg
    aria-hidden
    className="pixel-arrow"
    fill="currentColor"
    shapeRendering="crispEdges"
    viewBox="0 0 7 5"
    xmlns="http://www.w3.org/2000/svg"
  >
    <path className="pixel-arrow-shaft" d="M0 2h5v1h-5z" />
    <path d="M3 0h1v1h-1zM4 1h1v1h-1zM5 2h1v1h-1zM4 3h1v1h-1zM3 4h1v1h-1z" />
  </svg>
);
