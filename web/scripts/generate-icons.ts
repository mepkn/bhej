// Renders the PNG app icons Android needs for installing the web app from
// public/favicon.svg. Run after changing the icon: node scripts/generate-icons.ts
import { Resvg } from "@resvg/resvg-js";
import { readFileSync, writeFileSync } from "node:fs";

const svg = readFileSync("public/favicon.svg", "utf8");
// Maskable: full-bleed square, the drop inside the central safe zone.
const maskable = svg
  .replace('rx="8"', 'rx="0"')
  .replace(/(<rect[^>]*\/>)/, '$1<g transform="translate(16 16) scale(0.72) translate(-16 -15)">')
  .replace("</svg>", "</g></svg>");

function render(source: string, size: number, out: string) {
  const png = new Resvg(source, { fitTo: { mode: "width", value: size } }).render().asPng();
  writeFileSync(out, png);
  console.log(`✔ ${out}`);
}

render(svg, 192, "public/icon-192.png");
render(svg, 512, "public/icon-512.png");
render(maskable, 512, "public/icon-maskable-512.png");
