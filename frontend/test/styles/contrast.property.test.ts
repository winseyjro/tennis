// Feature: 10-frontend-app, Property 7: Every token pair meets its contrast ratio
// **Validates: Requirements 21.1, 21.3, 21.4**
//
// The ratios are recomputed from tokens.css itself, so a token edit that breaks a pair fails here rather than in an
// axe run on one page. tokens.css is read as text: Jest maps CSS imports to a stub, and the values the browser uses
// are the ones in the file. Tokens are Tailwind 4 colour variables (`--color-<token>`, so `bg-ball` and `text-ink`
// exist); light values sit in `@theme`, dark overrides under `@media (prefers-color-scheme: dark)`, and a token the
// dark block doesn't override keeps its light value there, as in the browser.
//
// `on-ball` (text on ball fills) isn't in the design's table yet: dark `ink` on `ball` is 1.09:1, so text on a ball
// fill gets its own token, `#0C1B16` in both modes (your decision while writing task 6.1).
import * as fc from "fast-check";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";
type Mode = "light" | "dark";
type TokenValues = Readonly<Record<string, string>>;
interface Pair {
  readonly fg: string;
  readonly bg: string;
  readonly min: number;
}
const MODES: readonly Mode[] = ["light", "dark"];
const FRONTEND_DIR: string = join(__dirname, "..", "..");
const SRC_DIR: string = join(FRONTEND_DIR, "src");
const TOKENS_PATH: string = join(SRC_DIR, "styles", "tokens.css");
// WCAG 2.2 SC 1.4.3 (text) and SC 1.4.11 (UI component boundaries).
const TEXT: number = 4.5;
const UI: number = 3;
// The design's Colour tokens table, light then dark, plus `on-ball` (see the header).
const DESIGN_TOKENS: Readonly<Record<string, readonly [light: string, dark: string]>> = {
  canvas: ["#F7F7F2", "#08110E"],
  surface: ["#FFFFFF", "#0F1C17"],
  ink: ["#0C1B16", "#EAF1EC"],
  "ink-muted": ["#4B5B55", "#9DB0A7"],
  line: ["#E2E4DC", "#20332B"],
  "control-border": ["#6B7872", "#6E847A"],
  grass: ["#0E5A43", "#4ADE9B"],
  "on-grass": ["#FFFFFF", "#06140C"],
  ball: ["#D7F34A", "#D7F34A"],
  "on-ball": ["#0C1B16", "#0C1B16"],
  clay: ["#B4532A", "#F08A5D"],
  "court-blue": ["#1F4E99", "#7AA7F0"],
  danger: ["#B42318", "#F87171"],
};
// Every pair the table's Contrast column lists. `grass` is text (links) as well as fills, so it needs 4.5. `line` is
// decorative only and has no pair; `ball` is a fill, so it appears only as a background.
const PAIRS: readonly Pair[] = [
  { fg: "ink", bg: "surface", min: TEXT },
  { fg: "ink-muted", bg: "surface", min: TEXT },
  { fg: "grass", bg: "surface", min: TEXT },
  { fg: "on-grass", bg: "grass", min: TEXT },
  { fg: "on-ball", bg: "ball", min: TEXT },
  { fg: "clay", bg: "surface", min: TEXT },
  { fg: "court-blue", bg: "surface", min: TEXT },
  { fg: "danger", bg: "surface", min: TEXT },
  { fg: "control-border", bg: "surface", min: UI },
  { fg: "control-border", bg: "canvas", min: UI },
];
/** Relative luminance of a #RGB or #RRGGBB colour (WCAG 2.2 definition). */
function luminance(hex: string): number {
  const group: string | undefined = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex)?.[1];
  if (group === undefined) {
    throw new Error(`${hex} is not a #RGB or #RRGGBB colour`);
  }
  const digits: string = group.length === 3 ? [...group].map((d) => d + d).join("") : group;
  const linear = (offset: number): number => {
    const channel: number = parseInt(digits.slice(offset, offset + 2), 16) / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * linear(0) + 0.7152 * linear(2) + 0.0722 * linear(4);
}
/** WCAG contrast ratio, unrounded: 4.49 doesn't pass 4.5. */
function contrastRatio(a: string, b: string): number {
  const first: number = luminance(a);
  const second: number = luminance(b);
  return (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05);
}
/** Top-level blocks of a comment-free stylesheet, as prelude and body (enough for tokens.css; no strings with braces). */
function topLevelBlocks(css: string): { prelude: string; body: string }[] {
  const blocks: { prelude: string; body: string }[] = [];
  let depth: number = 0;
  let preludeStart: number = 0;
  let bodyStart: number = 0;
  let prelude: string = "";
  for (let i: number = 0; i < css.length; i += 1) {
    if (css[i] === "{") {
      if (depth === 0) {
        prelude = css.slice(preludeStart, i).trim();
        bodyStart = i + 1;
      }
      depth += 1;
    } else if (css[i] === "}") {
      depth -= 1;
      if (depth === 0) {
        blocks.push({ prelude, body: css.slice(bodyStart, i) });
        preludeStart = i + 1;
      }
    } else if (css[i] === ";" && depth === 0) {
      // A statement such as `@import "tailwindcss";` ends here.
      preludeStart = i + 1;
    }
  }
  return blocks;
}
function colourVariables(body: string): Record<string, string> {
  const values: Record<string, string> = {};
  for (const [, name, value] of body.matchAll(/--color-([\w-]+)\s*:\s*([^;}]+)/g)) {
    if (name !== undefined && value !== undefined) {
      values[name] = value.trim();
    }
  }
  return values;
}
function parseTokens(css: string): Record<Mode, TokenValues> {
  const blocks: { prelude: string; body: string }[] = topLevelBlocks(css.replace(/\/\*[\s\S]*?\*\//g, ""));
  const light: Record<string, string> = {};
  const darkOverrides: Record<string, string> = {};
  for (const { prelude, body } of blocks) {
    if (/^@theme\b/.test(prelude)) {
      Object.assign(light, colourVariables(body));
    } else if (/^@media\b/.test(prelude) && /prefers-color-scheme\s*:\s*dark/.test(prelude)) {
      Object.assign(darkOverrides, colourVariables(body));
    }
  }
  return { light, dark: { ...light, ...darkOverrides } };
}
let cachedTokens: Record<Mode, TokenValues> | undefined;
function loadTokens(): Record<Mode, TokenValues> {
  if (cachedTokens === undefined) {
    if (!existsSync(TOKENS_PATH)) {
      throw new Error(`${relative(FRONTEND_DIR, TOKENS_PATH)} doesn't exist (S10 task 6.2 writes it)`);
    }
    cachedTokens = parseTokens(readFileSync(TOKENS_PATH, "utf8"));
  }
  return cachedTokens;
}
function tokenValue(mode: Mode, token: string): string {
  const value: string | undefined = loadTokens()[mode][token];
  if (value === undefined) {
    throw new Error(`tokens.css defines no ${mode} value for --color-${token}`);
  }
  return value;
}
function designValues(mode: Mode): Record<string, string> {
  const index: 0 | 1 = mode === "light" ? 0 : 1;
  return Object.fromEntries(Object.entries(DESIGN_TOKENS).map(([token, values]) => [token, values[index]]));
}
// CSS properties that set a text, border or outline colour, longhand or shorthand.
const CSS_COLOUR_DECLARATION: RegExp =
  /(?:^|[;{\s])(color|border(?:-(?:top|right|bottom|left|inline|block)(?:-(?:start|end))?)?(?:-color)?|outline(?:-color)?)\s*:([^;{}]*)/gi;
// Tailwind utilities for the same colours, plus `ring` (Tailwind's focus ring), with any variants, an opacity
// modifier, or an arbitrary value that names the token.
const TAILWIND_COLOUR_UTILITY: RegExp =
  /(?<![\w-])(?:[\w-]+:)*!?(?:text|border(?:-[xytrblse])?|outline|ring)-(?:ball(?![\w-])|\[[^\]\s]*\bball\b[^\]\s]*\])/g;
/** Every use of `ball` as a text, border, outline or ring colour in one source file. */
function ballMisuses(source: string, isCss: boolean): string[] {
  const found: string[] = [];
  if (isCss) {
    for (const [, property = "", value = ""] of source
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .matchAll(CSS_COLOUR_DECLARATION)) {
      if (/\bball\b/.test(value)) {
        found.push(`${property}:${value}`.trim());
      }
    }
  }
  for (const match of source.matchAll(TAILWIND_COLOUR_UTILITY)) {
    found.push(match[0]);
  }
  return found;
}
function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { recursive: true, encoding: "utf8" })
    .filter((path) => /\.(css|tsx?|html)$/.test(path))
    .map((path) => join(dir, path));
}
describe("R21.3 the contrast ratio", () => {
  it("matches the WCAG reference values", () => {
    expect(contrastRatio("#FFFFFF", "#000000")).toBeCloseTo(21, 5);
    expect(contrastRatio("#000", "#000")).toBe(1);
    // The design's figure for ball on white.
    expect(contrastRatio("#D7F34A", "#FFFFFF")).toBeCloseTo(1.25, 2);
  });
});
describe("R21.1 tokens.css defines the design's colour tokens", () => {
  it("the parser reads light values from @theme and dark overrides from the dark media query", () => {
    const css: string = [
      '@import "tailwindcss";',
      "/* --color-ink: #FF0000; */",
      "@theme { --color-ink: #0C1B16; --color-ball: #D7F34A; --font-sans: Inter; }",
      "@media (prefers-color-scheme: dark) { :root { --color-ink: #EAF1EC; } }",
      "@media (min-width: 640px) { :root { --color-ink: #123456; } }",
    ].join("\n");
    expect(parseTokens(css)).toEqual({
      light: { ink: "#0C1B16", ball: "#D7F34A" },
      dark: { ink: "#EAF1EC", ball: "#D7F34A" },
    });
  });
  it.each(MODES)("with the %s values", (mode) => {
    const defined: TokenValues = loadTokens()[mode];
    const actual: Record<string, string | undefined> = Object.fromEntries(
      Object.keys(DESIGN_TOKENS).map((token) => [token, defined[token]?.toUpperCase()]),
    );
    expect(actual).toEqual(designValues(mode));
  });
});
describe("R21.3 every listed token pair meets its contrast ratio", () => {
  const cases: [Mode, string, string, number][] = MODES.flatMap((mode) =>
    PAIRS.map((pair): [Mode, string, string, number] => [mode, pair.fg, pair.bg, pair.min]),
  );
  it.each(cases)("%s: %s on %s reaches %d:1", (mode, fg, bg, min) => {
    expect(contrastRatio(tokenValue(mode, fg), tokenValue(mode, bg))).toBeGreaterThanOrEqual(min);
  });
  // Feature: 10-frontend-app, Property 7: Every token pair meets its contrast ratio
  it("Property 7: every token pair meets its contrast ratio, light and dark", async () => {
    loadTokens();
    await fc.assert(
      fc.property(fc.constantFrom(...MODES), fc.constantFrom(...PAIRS), (mode, pair) => {
        expect(contrastRatio(tokenValue(mode, pair.fg), tokenValue(mode, pair.bg))).toBeGreaterThanOrEqual(pair.min);
      }),
      { numRuns: 100 },
    );
  });
});
describe("R21.4 ball is only a background or fill", () => {
  it("the detector finds ball colour declarations and utilities, and ignores fills", () => {
    const css: string = [
      ".a { color: var(--color-ball); }",
      ".b { border: 1px solid var(--color-ball) }",
      ".c { outline-color: var(--color-ball); }",
      ".d { @apply hover:text-ball; }",
      ":root { --color-ball: #D7F34A; background-color: var(--color-ball); fill: var(--color-ball); }",
      "/* color: var(--color-ball) */",
    ].join("\n");
    expect(ballMisuses(css, true)).toEqual([
      "color: var(--color-ball)",
      "border: 1px solid var(--color-ball)",
      "outline-color: var(--color-ball)",
      "hover:text-ball",
    ]);
    const tsx: string =
      'className="bg-ball fill-ball text-ink border-ball/40 focus-visible:ring-ball text-[var(--color-ball)]"';
    expect(ballMisuses(tsx, false)).toEqual([
      "border-ball",
      "focus-visible:ring-ball",
      "text-[var(--color-ball)]",
    ]);
  });
  it("no file under src/ uses ball as a text, border, outline or ring colour", () => {
    const misuses: string[] = sourceFiles(SRC_DIR).flatMap((file) =>
      ballMisuses(readFileSync(file, "utf8"), file.endsWith(".css")).map(
        (use) => `${relative(FRONTEND_DIR, file)}: ${use}`,
      ),
    );
    expect(misuses).toEqual([]);
  });
});
