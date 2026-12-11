// Renders a share image per page in src/og-pages.ts, and the homepage's, from
// the OG template (scripts/og-template.png, 2400x1260, labelled "/INFERENCE").
// Run from product/website: pnpm exec tsx scripts/og-images.mjs
// Needs Playwright's Chromium, as installed for the console's tests.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { ogImageFor, ogPages } from "../src/og-pages.ts";

const website = fileURLToPath(new URL("..", import.meta.url));
const template =
  process.argv[2] ?? fileURLToPath(new URL("og-template.png", import.meta.url));

const require = createRequire(import.meta.url);
const { chromium } = require(
  require.resolve("@playwright/test", {
    paths: [website, `${website}../services/console`],
  }),
);

const background = `data:image/png;base64,${readFileSync(template).toString("base64")}`;
const escape = (text) =>
  text.replace(
    /[&<>]/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c],
  );

// The template's label sits on flat #181818 under the wordmark (caps from
// y 326, baseline 359.5); that band is painted over and the page name set
// again in the same type. The homepage keeps only the wordmark.
const page = (name) => `<!doctype html>
<link rel="preconnect" href="https://fonts.gstatic.com" />
<link href="https://fonts.googleapis.com/css2?family=Barlow:wght@600&display=block" rel="stylesheet" />
<style>
  html, body { margin: 0; width: 2400px; height: 1260px; overflow: hidden; background: #181818; }
  .bg { position: absolute; inset: 0; background: url(${background}) 0 0 / 2400px 1260px; }
  .clear { position: absolute; left: 100px; top: 300px; width: 1350px; height: 90px; background: #181818; }
  .label { position: absolute; left: 115px; top: 317px; color: #e6e6e6;
    font: 600 47px/1 Barlow, sans-serif; letter-spacing: 0.095em; text-transform: uppercase;
    white-space: nowrap; }
</style>
<div class="bg"></div><div class="clear"></div>
${name ? `<div class="label">/${escape(name)}</div>` : ""}`;

mkdirSync(`${website}public/og`, { recursive: true });
const browser = await chromium.launch();
const tab = await browser.newPage({ viewport: { width: 2400, height: 1260 } });
const images = [
  ...Object.entries(ogPages).map(([path, name]) => [
    `${website}public${ogImageFor(path)}`,
    name,
  ]),
  [`${website}public/brand/og-home.jpg`, null],
];
for (const [out, name] of images) {
  await tab.setContent(page(name), { waitUntil: "networkidle" });
  await tab.evaluate(() => document.fonts.ready);
  const shot = await tab.screenshot({ type: "jpeg", quality: 90 });
  // Downscale to 1200x630 in the browser for a clean resample.
  const small = await tab.evaluate(async (b64) => {
    const img = new Image();
    img.src = `data:image/jpeg;base64,${b64}`;
    await img.decode();
    const c = document.createElement("canvas");
    c.width = 1200;
    c.height = 630;
    const x = c.getContext("2d");
    x.imageSmoothingQuality = "high";
    x.drawImage(img, 0, 0, 1200, 630);
    return c.toDataURL("image/jpeg", 0.86).split(",")[1];
  }, shot.toString("base64"));
  writeFileSync(out, Buffer.from(small, "base64"));
  console.log(out);
}
await browser.close();
