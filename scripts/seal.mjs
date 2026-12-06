import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";

const file = new URL("../dist/index.html", import.meta.url);
const html = await readFile(file, "utf8");
const scripts = [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)];
const styles = [...html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/g)];
if (
  scripts.length !== 1 ||
  styles.length !== 1 ||
  !html.includes('<meta charset="utf-8" />')
) {
  throw new Error(
    "Expected one bundled script and style in the standalone distribution.",
  );
}
const hash = (content) =>
  "'sha256-" +
  createHash("sha256")
    .update(content.replace(/\r\n?/g, "\n"))
    .digest("base64") +
  "'";
const policy = [
  "default-src 'none'",
  "script-src " + hash(scripts[0][1]),
  "style-src " + hash(styles[0][1]),
  "connect-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "img-src data:",
  "font-src data:",
  "worker-src blob:",
].join("; ");
const [projectLicense, zodLicense, viteLicenses, interLicense, plexLicense] =
  await Promise.all(
    [
      "../LICENSE",
      "../node_modules/zod/LICENSE",
      "../node_modules/vite/LICENSE.md",
      "../src/assets/fonts/Inter-OFL.txt",
      "../src/assets/fonts/IBM-Plex-OFL.txt",
    ].map((path) => readFile(new URL(path, import.meta.url), "utf8")),
  );
const viteCore = viteLicenses.slice(0, viteLicenses.indexOf("\n# ", 2));
const notices = [
  projectLicense,
  "Zod\n" + zodLicense,
  viteCore,
  interLicense,
  plexLicense,
  "European Central Bank reference data, EXR.D.{USD,GBP,CAD,CHF}.EUR.SP00.A\nhttps://www.ecb.europa.eu/services/using-our-site/disclaimer/html/index.en.html",
  "National Bank of Ukraine reference prices (transformed into EUR per gram)\nhttps://data.gov.ua/dataset/c0e4da17-2e98-4cfd-90c0-03f32a17189b\nhttps://creativecommons.org/licenses/by/4.0/",
]
  .map((notice) => notice.trim())
  .join("\n\n");
await writeFile(
  file,
  html.replace(
    '<meta charset="utf-8" />',
    '<meta charset="utf-8" />\n    <meta http-equiv="Content-Security-Policy" content="' +
      policy +
      '" />',
  ) +
    "\n<!-- Distribution notices\n" +
    notices.replaceAll("--", "—") +
    "\n-->\n",
);
