/* Stage the shared TravelForge interface into the Android shell by A.R.J.
   Only the listed app files are copied; nothing else enters the APK. */
import { copyFileSync, mkdirSync, rmSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "..");
const www = join(here, "..", "www");
const files = [
  "index.html", "style.css", "core.js", "app.js", "guide.js",
  "manifest.webmanifest", "locale-en.js", "icon.svg", "icon-192.png",
  "icon-512.png", "icon-maskable-512.png", "apple-touch-icon.png", "favicon.ico", "arj-home.webp", "arj-donate.webp"
];
if (existsSync(www)) rmSync(www, { recursive: true, force: true });
mkdirSync(www, { recursive: true });
for (const file of files) {
  copyFileSync(join(root, file), join(www, file));
}
console.log("Staged " + files.length + " files into mobile/www");
