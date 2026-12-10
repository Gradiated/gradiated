/* The website's Login and Start Research links add `from=website`: its rail
   has just grown across the screen, so the sign-in starts dark and comes in
   from the rail's colour. Read at startup, before the router drops it. */
export const WEBSITE_ARRIVAL =
  new URLSearchParams(window.location.search).get("from") === "website";

let pending = WEBSITE_ARRIVAL;

/* True once, for the first screen that plays the arrival. */
/* index.html paints the rail's ink over the page until the sign-in is up. */
export const releaseArrivalInk = () =>
  document.getElementById("website-arrival-ink")?.remove();

export const takeWebsiteArrival = () => {
  const arrived = pending;
  pending = false;

  return arrived;
};
