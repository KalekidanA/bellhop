import { chromium } from "playwright";
import { writeFileSync, mkdirSync } from "node:fs";
const out = process.argv[2];
mkdirSync(out, { recursive: true });
const door = (stroke, ground) => `<path d="M9 26V14a7 7 0 0 1 14 0v12" stroke="${stroke}" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/><circle cx="19" cy="19" r="1.3" fill="${stroke}"/><path d="M4.5 26.5h23" stroke="${ground}" stroke-width="2.4" stroke-linecap="round"/>`;
// scale = fraction of the canvas the 32-unit mark spans
const svg = (size, { bg, scale, stroke = "#D9572B", ground = "#1F1B16", radius = 0 }) => {
  const s = (size * scale) / 32;
  const off = (size - 32 * s) / 2;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">${bg ? `<rect width="${size}" height="${size}" rx="${radius}" fill="${bg}"/>` : ""}<g transform="translate(${off} ${off - s}) scale(${s})" fill="none">${door(stroke, ground)}</g></svg>`;
};
const inbox = (size) => `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 24 24"><rect width="24" height="24" fill="#FAF7F2"/><g transform="translate(4.8 4.8) scale(0.6)" fill="none" stroke="#8A8178" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 13h5l1.5 2.5h5L16 13h5"/><path d="M5 5h14l2 8v6H3v-6z"/></g></svg>`;
const icons = {
  "icon-192.png": [192, svg(192, { bg: "#FAF7F2", scale: 0.78, radius: 36 })],
  "icon-512.png": [512, svg(512, { bg: "#FAF7F2", scale: 0.78, radius: 96 })],
  "maskable-512.png": [512, svg(512, { bg: "#FAF7F2", scale: 0.56 })],
  "apple-touch-icon.png": [180, svg(180, { bg: "#FAF7F2", scale: 0.68 })],
  "badge-96.png": [96, svg(96, { scale: 0.9, stroke: "#FFFFFF", ground: "#FFFFFF" })],
  "inbox-192.png": [192, inbox(192)],
  "inbox-512.png": [512, inbox(512)],
};
const browser = await chromium.launch();
const page = await browser.newPage();
for (const [name, [size, markup]] of Object.entries(icons)) {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(`<html><body style="margin:0;background:transparent">${markup}</body></html>`);
  writeFileSync(`${out}/${name}`, await page.screenshot({ omitBackground: true, clip: { x: 0, y: 0, width: size, height: size } }));
}
await browser.close();
