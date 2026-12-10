import { releaseTheme } from "@/lib/theme";

/* The website's Login and Start Research links open /login with
   `from=website`: its rail has just grown across the screen, so the sign-in
   starts dark and comes in from the rail's colour. index.html reads the
   marker the same way, with this same test, to paint the ink before the app
   loads. Read at startup, before the router drops it. */
export const isWebsiteArrival = (location: {
  pathname: string;
  search: string;
}) =>
  location.pathname === "/login" &&
  /[?&]from=website(&|$)/.test(location.search);

export const WEBSITE_ARRIVAL = isWebsiteArrival(window.location);

let pending = WEBSITE_ARRIVAL;

/* True once, for the first screen that plays the arrival. */
export const takeWebsiteArrival = () => {
  const arrived = pending;
  pending = false;

  return arrived;
};

/* index.html paints the rail's ink over the page until the sign-in is up. */
export const releaseArrivalInk = () =>
  document.getElementById("website-arrival-ink")?.remove();

/* Off the sign-in, by whatever route, the arrival is over: the ink goes and
   the user's own theme comes back. */
export const endWebsiteArrival = () => {
  releaseArrivalInk();
  releaseTheme();
};
