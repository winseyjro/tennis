// What the built HTML files and frontend/dist hold for the CSP, link previews, the home-screen install, the font and
// the deployable layout (S10 R20.3 to R20.5, R22.2, R24.1, R24.3, R24.5, R25.3, R25.4). Part of the `frontend-build`
// Jest project, which the verify `frontend-build` step runs after `npm run build -w frontend` (see distFiles.ts).
//
// prerender.test.ts already checks app.html's noindex, and index.html's title, description, canonical, og:title,
// og:description, og:type, og:url and JSON-LD, so they aren't repeated here. The dev server's HTML (R24.2) is checked
// by ../viteConfig.test.ts, in the frontend project, because it needs no build.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import {
  BUILD_HINT,
  DIST_DIR,
  onlyAttribute,
  PROD_ORIGIN,
  readDist,
  readDistHtml,
  ROUTE_MANIFEST_FILE,
} from "./distFiles";

/** Every HTML file of the production build (R24.1); both get the same head from Vite's index.html. */
const HTML_FILES: readonly string[] = ["index.html", "app.html"];
/** S09's literal, which S09's renderIndexHtml replaces with the stage's policy (D24). */
const CSP_PLACEHOLDER: string = "{{CONTENT_SECURITY_POLICY}}";
const FRONTEND_DIR: string = join(__dirname, "..", "..");
/** The hand-made static files, copied by Vite to dist/assets/ (D23). */
const PUBLIC_ASSETS_DIR: string = join(FRONTEND_DIR, "public", "assets");
const TOKENS_PATH: string = join(FRONTEND_DIR, "src", "styles", "tokens.css");
/** Vite's `[name]-[hash].[ext]`: an 8-character base64url content hash before the extension. */
const CONTENT_HASH: RegExp = /-[A-Za-z0-9_-]{8}\.[a-z0-9]+$/;
/** D23: a hand-made file carries its version, `icon-192.v1.png`, because assets/ is cached as immutable. */
const VERSIONED: RegExp = /\.v\d+\./;
const FONT_FILE: RegExp = /\.(?:woff2?|ttf|otf|eot)$/;
/** The files R25.4 requires a content hash on: JavaScript, CSS and fonts. */
const HASHED_KIND: RegExp = /\.(?:js|css|woff2?|ttf|otf|eot)$/;
const PNG_SIGNATURE: Buffer = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** Every file under dist/assets/, as a path relative to dist (`assets/x.js`). */
function assetFiles(): string[] {
  const dir: string = join(DIST_DIR, "assets");
  if (!existsSync(dir)) throw new Error(`frontend/dist/assets is missing: ${BUILD_HINT}`);
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name).slice(DIST_DIR.length + 1).split("\\").join("/"))
    .sort();
}

function scriptFiles(): string[] {
  return assetFiles().filter((file: string) => file.endsWith(".js"));
}

function readDistBytes(relativePath: string): Buffer {
  const file: string = join(DIST_DIR, relativePath);
  if (!existsSync(file)) throw new Error(`frontend/dist/${relativePath} is missing`);
  return readFileSync(file);
}

/** The pixel size from a PNG's IHDR chunk; fails when the file isn't a PNG. */
function pngSize(relativePath: string): { width: number; height: number } {
  const bytes: Buffer = readDistBytes(relativePath);
  if (!bytes.subarray(0, 8).equals(PNG_SIGNATURE)) throw new Error(`frontend/dist/${relativePath} is not a PNG`);
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

/**
 * The dist path a same-origin `/assets/…` URL (or the prod-origin absolute form) serves. Fails unless the URL is under
 * /assets/ with a versioned name and the file is in dist, so S09's assets deployment ships it (D23).
 */
function versionedAsset(url: string | null): string {
  const path: string = (url ?? "").startsWith(PROD_ORIGIN) ? (url ?? "").slice(PROD_ORIGIN.length) : (url ?? "");
  expect(path).toMatch(/^\/assets\/[^/?#]+$/);
  expect(basename(path)).toMatch(VERSIONED);
  const relativePath: string = path.slice(1);
  expect(existsSync(join(DIST_DIR, relativePath))).toBe(true);
  return relativePath;
}

function cspMetas(page: Document): Element[] {
  return Array.from(page.querySelectorAll("meta[http-equiv]")).filter(
    (meta: Element) => meta.getAttribute("http-equiv")?.toLowerCase() === "content-security-policy",
  );
}

/** A colour token's value from tokens.css: light from `@theme`, dark from the `prefers-color-scheme: dark` block. */
function token(name: string, mode: "light" | "dark"): string {
  const css: string = readFileSync(TOKENS_PATH, "utf8");
  const darkStart: number = css.indexOf("@media (prefers-color-scheme: dark)");
  const block: string = mode === "light" ? css.slice(0, darkStart) : css.slice(darkStart);
  const match: RegExpExecArray | null = new RegExp(`--color-${name}:\\s*(#[0-9A-Fa-f]{6})\\b`).exec(block);
  if (match === null) throw new Error(`tokens.css has no ${mode} --color-${name}`);
  return (match[1] as string).toUpperCase();
}

function outerHtml(element: Element): string {
  return element.outerHTML;
}

describe("R24.1 the CSP <meta> holds the Csp_Placeholder", () => {
  it.each(HTML_FILES)("%s has exactly one, straight after <meta charset> at the top of <head>", (file: string) => {
    const page: Document = readDistHtml(file);
    const metas: Element[] = cspMetas(page);
    expect(metas.map(outerHtml)).toHaveLength(1);
    const csp: Element = metas[0] as Element;
    expect(csp.getAttribute("http-equiv")).toBe("Content-Security-Policy");
    expect(csp.getAttribute("content")).toBe(CSP_PLACEHOLDER);
    // A CSP <meta> governs only what comes after it, so nothing but the charset may precede it.
    const charset: Element | null = page.head.firstElementChild;
    expect(charset?.tagName).toBe("META");
    expect(charset?.hasAttribute("charset")).toBe(true);
    expect(charset?.nextElementSibling).toBe(csp);
  });

  it.each(HTML_FILES)("%s holds the placeholder text exactly once, as S09's renderIndexHtml requires", (file: string) => {
    expect(readDist(file).split(CSP_PLACEHOLDER)).toHaveLength(2);
  });
});

describe("R24.3 no inline script or style in the built HTML", () => {
  it.each(HTML_FILES)("%s has no inline script apart from JSON-LD data blocks, and no inline handler", (file: string) => {
    const page: Document = readDistHtml(file);
    const inline: string[] = Array.from(page.querySelectorAll("script"))
      .filter((script: Element) => script.getAttribute("type") !== "application/ld+json")
      .filter((script: Element) => (script.textContent ?? "").trim() !== "")
      .map(outerHtml);
    expect(inline).toEqual([]);
    const handlers: string[] = Array.from(page.querySelectorAll("*")).flatMap((element: Element) =>
      element
        .getAttributeNames()
        .filter((name: string) => name.toLowerCase().startsWith("on"))
        .map((name: string) => `<${element.tagName.toLowerCase()} ${name}>`),
    );
    expect(handlers).toEqual([]);
  });

  it.each(HTML_FILES)("%s has no <style> element and no style attribute", (file: string) => {
    const page: Document = readDistHtml(file);
    expect(Array.from(page.querySelectorAll("style")).map(outerHtml)).toEqual([]);
    expect(Array.from(page.querySelectorAll("[style]")).map((element: Element) => element.tagName)).toEqual([]);
  });
});

describe("R22.2 the viewport meta tag", () => {
  it.each(HTML_FILES)("%s covers the display and never limits zoom", (file: string) => {
    const content: string = onlyAttribute(readDistHtml(file), 'meta[name="viewport"]', "content") ?? "";
    const settings: Map<string, string> = new Map(
      content.split(",").map((part: string) => {
        const [key = "", value = ""] = part.split("=").map((side: string) => side.trim().toLowerCase());
        return [key, value];
      }),
    );
    expect(settings.get("width")).toBe("device-width");
    expect(settings.get("viewport-fit")).toBe("cover");
    expect(settings.has("maximum-scale")).toBe(false);
    expect(["no", "0"]).not.toContain(settings.get("user-scalable"));
  });
});

describe("R20.3 link previews in index.html", () => {
  it("has og:image, an absolute https://courtping.net/assets/ URL of a 1200 × 630 PNG in dist", () => {
    const image: string | null = onlyAttribute(readDistHtml("index.html"), 'meta[property="og:image"]', "content");
    expect(image).toMatch(new RegExp(`^${PROD_ORIGIN.replace(/[.]/g, "\\.")}/assets/[^/]+\\.png$`));
    expect(pngSize(versionedAsset(image))).toEqual({ width: 1200, height: 630 });
  });

  it("has twitter:card summary_large_image", () => {
    expect(onlyAttribute(readDistHtml("index.html"), 'meta[name="twitter:card"]', "content")).toBe("summary_large_image");
  });

  it("gives every Open Graph and Twitter URL as an absolute https://courtping.net URL", () => {
    const page: Document = readDistHtml("index.html");
    const tags: Element[] = Array.from(page.querySelectorAll('meta[property^="og:"], meta[name^="twitter:"]'));
    const urls: string[] = tags
      .map((meta: Element) => meta.getAttribute("content") ?? "")
      .filter((content: string) => /^(?:\/|[a-z][a-z0-9+.-]*:)/i.test(content));
    expect(urls.length).toBeGreaterThanOrEqual(2);
    for (const url of urls) expect(url.startsWith(`${PROD_ORIGIN}/`)).toBe(true);
  });
});

describe("R20.4 the web app manifest, icons and theme-color, all under /assets/", () => {
  it.each(HTML_FILES)("%s links one versioned manifest under /assets/", (file: string) => {
    const href: string | null = onlyAttribute(readDistHtml(file), 'link[rel="manifest"]', "href");
    expect(href).toMatch(/\.webmanifest$/);
    versionedAsset(href);
  });

  it("the manifest is standalone CourtPing at /home, with the light theme colours and 192 and 512 px icons", () => {
    const href: string | null = onlyAttribute(readDistHtml("index.html"), 'link[rel="manifest"]', "href");
    const manifest = JSON.parse(readDist(versionedAsset(href))) as {
      name?: unknown;
      display?: unknown;
      start_url?: unknown;
      theme_color?: unknown;
      background_color?: unknown;
      icons?: { src?: string; sizes?: string; type?: string }[];
    };
    expect(manifest.name).toBe("CourtPing");
    expect(manifest.display).toBe("standalone");
    expect(manifest.start_url).toBe("/home");
    // The headers are `surface` and the page is `canvas`, so the browser chrome and splash match them (light: a
    // manifest has one value).
    expect(String(manifest.theme_color).toUpperCase()).toBe(token("surface", "light"));
    expect(String(manifest.background_color).toUpperCase()).toBe(token("canvas", "light"));
    const icons = manifest.icons ?? [];
    for (const size of [192, 512]) {
      const icon = icons.find((entry) => entry.sizes === `${size}x${size}`);
      expect(icon).toMatchObject({ type: "image/png" });
      expect(pngSize(versionedAsset(icon?.src ?? null))).toEqual({ width: size, height: size });
    }
    for (const icon of icons) versionedAsset(icon.src ?? null);
  });

  it.each(HTML_FILES)("%s links a favicon and a 180 × 180 apple-touch-icon, versioned under /assets/", (file: string) => {
    const page: Document = readDistHtml(file);
    const favicons: Element[] = Array.from(page.querySelectorAll('link[rel~="icon"]'));
    expect(favicons.length).toBeGreaterThan(0);
    for (const icon of favicons) versionedAsset(icon.getAttribute("href"));
    const touchIcon: string | null = onlyAttribute(page, 'link[rel="apple-touch-icon"]', "href");
    expect(pngSize(versionedAsset(touchIcon))).toEqual({ width: 180, height: 180 });
  });

  it.each(HTML_FILES)("%s has theme-color for light and dark, the `surface` token of each", (file: string) => {
    const metas: Element[] = Array.from(readDistHtml(file).querySelectorAll('meta[name="theme-color"]'));
    const byScheme: Record<string, string> = Object.fromEntries(
      metas.map((meta: Element) => [
        (meta.getAttribute("media") ?? "").replace(/\s+/g, ""),
        (meta.getAttribute("content") ?? "").toUpperCase(),
      ]),
    );
    expect(metas).toHaveLength(2);
    expect(byScheme).toEqual({
      "(prefers-color-scheme:light)": token("surface", "light"),
      "(prefers-color-scheme:dark)": token("surface", "dark"),
    });
  });
});

describe("R25.3 one font file", () => {
  it("dist holds one font file, and the CSS and HTML reference only it, from /assets/", () => {
    const fonts: string[] = assetFiles().filter((file: string) => FONT_FILE.test(file));
    expect(fonts).toHaveLength(1);
    const fontUrl: string = `/${fonts[0] as string}`;
    const cssFontUrls: string[] = assetFiles()
      .filter((file: string) => file.endsWith(".css"))
      .flatMap((file: string) =>
        Array.from(readDist(file).matchAll(/url\(\s*["']?([^"')]+)["']?\s*\)/g), (match) => match[1] as string),
      )
      .filter((url: string) => FONT_FILE.test(url.split(/[?#]/)[0] as string));
    expect(cssFontUrls.length).toBeGreaterThan(0);
    for (const url of cssFontUrls) expect(url).toBe(fontUrl);
    for (const file of HTML_FILES) {
      const page: Document = readDistHtml(file);
      const preloads: string[] = Array.from(page.querySelectorAll('link[as="font"]')).map(
        (link: Element) => link.getAttribute("href") ?? "",
      );
      for (const href of preloads) expect(href).toBe(fontUrl);
      // No stylesheet, preload or font from another origin (R21.5).
      const external: string[] = Array.from(page.querySelectorAll("link[href]"))
        .filter((link: Element) => link.getAttribute("rel") !== "canonical")
        .map((link: Element) => link.getAttribute("href") ?? "")
        .filter((href: string) => /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(href));
      expect(external).toEqual([]);
    }
  });
});

describe("R25.4 what frontend/dist holds", () => {
  it(`holds only index.html, app.html, privacy.html, ${ROUTE_MANIFEST_FILE} and assets/`, () => {
    if (!existsSync(DIST_DIR)) throw new Error(`frontend/dist is missing: ${BUILD_HINT}`);
    expect(readdirSync(DIST_DIR).sort()).toEqual(["app.html", "assets", "index.html", "privacy.html", ROUTE_MANIFEST_FILE].sort());
  });

  it("names every JS, CSS and font file under assets/ with a content hash, and every other file hashed or versioned", () => {
    const files: string[] = assetFiles();
    expect(files.length).toBeGreaterThan(0);
    const unhashed: string[] = files.filter(
      (file: string) => HASHED_KIND.test(file) && !CONTENT_HASH.test(basename(file)),
    );
    expect(unhashed).toEqual([]);
    const unnamed: string[] = files.filter(
      (file: string) => !CONTENT_HASH.test(basename(file)) && !VERSIONED.test(basename(file)),
    );
    expect(unnamed).toEqual([]);
  });

  it("has a version in the name of every file in frontend/public/assets/, each copied unchanged to dist/assets/", () => {
    if (!existsSync(PUBLIC_ASSETS_DIR)) throw new Error("frontend/public/assets is missing");
    const sources: string[] = readdirSync(PUBLIC_ASSETS_DIR, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => join(entry.parentPath, entry.name).slice(PUBLIC_ASSETS_DIR.length + 1).split("\\").join("/"));
    expect(sources.length).toBeGreaterThan(0);
    expect(sources.filter((file: string) => !VERSIONED.test(basename(file)))).toEqual([]);
    for (const file of sources) {
      expect(readDistBytes(`assets/${file}`).equals(readFileSync(join(PUBLIC_ASSETS_DIR, file)))).toBe(true);
    }
  });
});

describe("R20.5 no service worker", () => {
  it("no bundled script or HTML file mentions serviceWorker", () => {
    const files: string[] = [...scriptFiles(), ...HTML_FILES];
    expect(files.filter((file: string) => readDist(file).includes("serviceWorker"))).toEqual([]);
  });
});

describe("R24.5 the production bundle has no console.log or console.debug", () => {
  it("no bundled script calls console.log or console.debug", () => {
    const call: RegExp = /\bconsole\s*(?:\.\s*(?:log|debug)\b|\[\s*["'`](?:log|debug)["'`]\s*\])/;
    expect(scriptFiles().filter((file: string) => call.test(readDist(file)))).toEqual([]);
  });
});
