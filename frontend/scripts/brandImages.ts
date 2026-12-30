// Draws CourtPing's hand-made images into frontend/public/assets/ (S10 R20.3, R20.4, design D23): the favicon, the
// home-screen and manifest icons, and the 1200 × 630 link-preview image. The PNGs are checked in, so the build needs
// nothing from here. Run it again only to change the artwork, and bump the `.v<n>.` in every changed file's name,
// because assets/ is cached as immutable for a year:
//
//   npx tsx frontend/scripts/brandImages.ts
//
// It uses Node's zlib only, so the artwork needs no image package (no new dependency in the build's supply chain).
// The mark is a tennis ball on grass, in the tokens.css palette. The preview's text uses a small built-in pixel font,
// because no font rasteriser is available without a dependency.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { crc32, deflateSync } from "node:zlib";
import { LANDING } from "../src/content/landing";

const OUT_DIR: string = join(__dirname, "..", "public", "assets");

type Rgb = readonly [number, number, number];

// tokens.css light values: the app's own colours, so the mark matches the headers and buttons.
const GRASS: Rgb = [0x0e, 0x5a, 0x43];
const BALL: Rgb = [0xd7, 0xf3, 0x4a];
const CANVAS: Rgb = [0xf7, 0xf7, 0xf2];
const ON_GRASS: Rgb = [0xff, 0xff, 0xff];

function hex([r, g, b]: Rgb): string {
  return `#${[r, g, b].map((channel: number) => channel.toString(16).padStart(2, "0")).join("").toUpperCase()}`;
}

class Image {
  readonly pixels: Uint8Array;
  constructor(
    readonly width: number,
    readonly height: number,
    background: Rgb,
  ) {
    this.pixels = new Uint8Array(width * height * 3);
    for (let i = 0; i < width * height; i += 1) this.pixels.set(background, i * 3);
  }
  get(x: number, y: number): Rgb {
    const i: number = (y * this.width + x) * 3;
    return [this.pixels[i] as number, this.pixels[i + 1] as number, this.pixels[i + 2] as number];
  }
  set(x: number, y: number, colour: Rgb): void {
    if (x >= 0 && y >= 0 && x < this.width && y < this.height) this.pixels.set(colour, (y * this.width + x) * 3);
  }
  rect(x: number, y: number, width: number, height: number, colour: Rgb): void {
    for (let row = y; row < y + height; row += 1) for (let col = x; col < x + width; col += 1) this.set(col, row, colour);
  }
}

/** A shape's colour at a point, or null where it leaves the image as it is. */
type Shape = (x: number, y: number) => Rgb | null;

const SAMPLES: number = 4;

/** Paints `shape` over the box with 4 × 4 samples per pixel, so its curved edges are smooth. */
function paint(image: Image, box: { x0: number; y0: number; x1: number; y1: number }, shape: Shape): void {
  for (let y = Math.max(0, Math.floor(box.y0)); y < Math.min(image.height, Math.ceil(box.y1)); y += 1) {
    for (let x = Math.max(0, Math.floor(box.x0)); x < Math.min(image.width, Math.ceil(box.x1)); x += 1) {
      const under: Rgb = image.get(x, y);
      const sum: [number, number, number] = [0, 0, 0];
      for (let sy = 0; sy < SAMPLES; sy += 1) {
        for (let sx = 0; sx < SAMPLES; sx += 1) {
          const colour: Rgb = shape(x + (sx + 0.5) / SAMPLES, y + (sy + 0.5) / SAMPLES) ?? under;
          sum[0] += colour[0];
          sum[1] += colour[1];
          sum[2] += colour[2];
        }
      }
      const n: number = SAMPLES * SAMPLES;
      image.set(x, y, [Math.round(sum[0] / n), Math.round(sum[1] / n), Math.round(sum[2] / n)]);
    }
  }
}

/**
 * The tennis ball: a `ball` disc of radius r with two white seams, each an arc of a circle centred 1.45 r to one
 * side, so the seams curve in towards the middle as on a real ball. The SVG favicon uses the same numbers.
 */
const SEAM_OFFSET: number = 1.45;
const SEAM_RADIUS: number = 0.95;
const SEAM_WIDTH: number = 0.11;

function drawBall(image: Image, cx: number, cy: number, r: number): void {
  const seamHalf: number = (SEAM_WIDTH * r) / 2;
  paint(image, { x0: cx - r, y0: cy - r, x1: cx + r, y1: cy + r }, (x: number, y: number) => {
    const dx: number = x - cx;
    const dy: number = y - cy;
    if (dx * dx + dy * dy > r * r) return null;
    for (const side of [-1, 1]) {
      const fromSeam: number = Math.hypot(dx - side * SEAM_OFFSET * r, dy) - SEAM_RADIUS * r;
      if (Math.abs(fromSeam) <= seamHalf) return CANVAS;
    }
    return BALL;
  });
}

/** A square app icon: the ball on grass, full bleed, because iOS and Android round the corners themselves. */
function icon(size: number): Image {
  const image: Image = new Image(size, size, GRASS);
  // 0.34 of the side keeps the ball inside the 40 % radius a maskable crop leaves.
  drawBall(image, size / 2, size / 2, size * 0.34);
  return image;
}

function faviconSvg(): string {
  const r: number = 22;
  const c: number = 32;
  const seamX: (side: number) => string = (side: number) => (c + side * SEAM_OFFSET * r).toFixed(1);
  const seam: (side: number) => string = (side: number) =>
    `<circle cx="${seamX(side)}" cy="${c}" r="${(SEAM_RADIUS * r).toFixed(1)}"/>`;
  // Presentation attributes only: a style attribute or element would need style-src 'unsafe-inline' (R24.3).
  return [
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">',
    `  <rect width="64" height="64" rx="14" fill="${hex(GRASS)}"/>`,
    `  <clipPath id="ball"><circle cx="${c}" cy="${c}" r="${r}"/></clipPath>`,
    `  <circle cx="${c}" cy="${c}" r="${r}" fill="${hex(BALL)}"/>`,
    `  <g clip-path="url(#ball)" fill="none" stroke="${hex(CANVAS)}" stroke-width="${(SEAM_WIDTH * r).toFixed(1)}">`,
    `    ${seam(-1)}`,
    `    ${seam(1)}`,
    "  </g>",
    "</svg>",
    "",
  ].join("\n");
}

/**
 * A 5 × 9 pixel font with just the letters the preview uses: rows 0 to 6 sit on the baseline, rows 7 and 8 are
 * descenders. An unknown character fails the script instead of drawing a gap.
 */
const GLYPHS: Readonly<Record<string, readonly string[]>> = {
  " ": [".....", ".....", ".....", ".....", ".....", ".....", ".....", ".....", "....."],
  C: [".###.", "#...#", "#....", "#....", "#....", "#...#", ".###.", ".....", "....."],
  G: [".###.", "#...#", "#....", "#.###", "#...#", "#...#", ".####", ".....", "....."],
  I: [".###.", "..#..", "..#..", "..#..", "..#..", "..#..", ".###.", ".....", "....."],
  P: ["####.", "#...#", "#...#", "####.", "#....", "#....", "#....", ".....", "....."],
  a: [".....", ".....", ".###.", "....#", ".####", "#...#", ".####", ".....", "....."],
  c: [".....", ".....", ".###.", "#....", "#....", "#...#", ".###.", ".....", "....."],
  e: [".....", ".....", ".###.", "#...#", "#####", "#....", ".###.", ".....", "....."],
  g: [".....", ".....", ".####", "#...#", "#...#", "#...#", ".####", "....#", ".###."],
  h: ["#....", "#....", "#.##.", "##..#", "#...#", "#...#", "#...#", ".....", "....."],
  i: ["..#..", ".....", ".##..", "..#..", "..#..", "..#..", ".###.", ".....", "....."],
  l: [".##..", "..#..", "..#..", "..#..", "..#..", "..#..", ".###.", ".....", "....."],
  m: [".....", ".....", "##.#.", "#.#.#", "#.#.#", "#.#.#", "#.#.#", ".....", "....."],
  n: [".....", ".....", "#.##.", "##..#", "#...#", "#...#", "#...#", ".....", "....."],
  o: [".....", ".....", ".###.", "#...#", "#...#", "#...#", ".###.", ".....", "....."],
  p: [".....", ".....", "####.", "#...#", "#...#", "#...#", "####.", "#....", "#...."],
  r: [".....", ".....", "#.##.", "##..#", "#....", "#....", "#....", ".....", "....."],
  s: [".....", ".....", ".####", "#....", ".###.", "....#", "####.", ".....", "....."],
  t: [".#...", ".#...", "####.", ".#...", ".#...", ".#..#", "..##.", ".....", "....."],
  u: [".....", ".....", "#...#", "#...#", "#...#", "#..##", ".##.#", ".....", "....."],
};
const GLYPH_ADVANCE: number = 6;
const CAP_ROWS: number = 7;

function textWidth(text: string, scale: number): number {
  return (text.length * GLYPH_ADVANCE - 1) * scale;
}

/** Draws `text` with its top-left corner at (x, y), one font pixel per `scale` × `scale` square. */
function drawText(image: Image, text: string, x: number, y: number, scale: number, colour: Rgb): void {
  [...text].forEach((character: string, index: number) => {
    const glyph: readonly string[] | undefined = GLYPHS[character];
    if (glyph === undefined) throw new Error(`the pixel font has no "${character}"`);
    glyph.forEach((row: string, rowIndex: number) => {
      [...row].forEach((cell: string, column: number) => {
        if (cell === "#") {
          image.rect(x + (index * GLYPH_ADVANCE + column) * scale, y + rowIndex * scale, scale, scale, colour);
        }
      });
    });
  });
}

/** The link preview (R20.3): the mark and the name on one line, the landing page's promise on two below. */
function ogImage(): Image {
  const width: number = 1200;
  const height: number = 630;
  const margin: number = 90;
  const image: Image = new Image(width, height, GRASS);
  const ballRadius: number = 100;
  const ballCentreY: number = 230;
  drawBall(image, margin + ballRadius, ballCentreY, ballRadius);
  const titleScale: number = 13;
  const titleX: number = margin + 2 * ballRadius + 60;
  drawText(image, "CourtPing", titleX, Math.round(ballCentreY - (CAP_ROWS * titleScale) / 2), titleScale, ON_GRASS);
  const words: string[] = LANDING.promise.split(" ");
  const lines: string[] = [words.slice(0, 5).join(" "), words.slice(5).join(" ")];
  const promiseScale: number = 6;
  lines.forEach((line: string, index: number) => {
    if (margin + textWidth(line, promiseScale) > width - margin) throw new Error(`"${line}" is too wide for ${width} px`);
    drawText(image, line, margin, 400 + index * 12 * promiseScale, promiseScale, ON_GRASS);
  });
  return image;
}

function chunk(type: string, data: Uint8Array): Buffer {
  const length: Buffer = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body: Buffer = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc: Buffer = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
}

/** An 8-bit RGB PNG, each row unfiltered. */
function png(image: Image): Buffer {
  const header: Buffer = Buffer.alloc(13);
  header.writeUInt32BE(image.width, 0);
  header.writeUInt32BE(image.height, 4);
  header.set([8, 2, 0, 0, 0], 8);
  const rowBytes: number = image.width * 3;
  const raw: Buffer = Buffer.alloc((rowBytes + 1) * image.height);
  for (let y = 0; y < image.height; y += 1) {
    raw.set(image.pixels.subarray(y * rowBytes, (y + 1) * rowBytes), y * (rowBytes + 1) + 1);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(raw, { level: 9 })),
    chunk("IEND", new Uint8Array(0)),
  ]);
}

function main(): void {
  mkdirSync(OUT_DIR, { recursive: true });
  const files: Record<string, Buffer | string> = {
    "favicon.v1.svg": faviconSvg(),
    "apple-touch-icon.v1.png": png(icon(180)),
    "icon-192.v1.png": png(icon(192)),
    "icon-512.v1.png": png(icon(512)),
    "og-image.v1.png": png(ogImage()),
  };
  for (const [name, content] of Object.entries(files)) writeFileSync(join(OUT_DIR, name), content);
  process.stdout.write(`brand images: ${Object.keys(files).join(", ")}\n`);
}

main();
