/**
 * @jest-environment node
 */
// The size check of `npm run build -w frontend` (S10 R25.1, R25.2), over fixture bundle metadata. Node rather than
// jsdom: the check runs in the build, on Node's zlib and Buffer.
//
// What is counted (16.3's definitions, recorded in tasks.md):
// - Landing_Page JS before first paint: the one entry chunk and every chunk it reaches through static `imports`, the
//   chunks the HTML loads as its module script and its modulepreloads. Dynamic imports (the idle session check, lazy
//   routes) load later and are left out.
// - Home-route JS: the Landing_Page set plus, for each module the Home route loads lazily, the chunk holding it and
//   every chunk that chunk reaches through static `imports`. Their own dynamic imports are left out unless named too.
// - CSS: every emitted `.css` file.
// Each file counts once, at the gzip size of its emitted content; a kB is 1,000 bytes, as Vite's report prints.
import { gzipSync } from "node:zlib";
import {
  BUDGETS,
  assertWithinBudgets,
  checkBudgets,
  gzipSize,
  measureBundle,
  type BundleSizes,
} from "../../../scripts/checks/sizeBudget";
import type { BundleLike } from "../../../scripts/checks/bundle";
import { SRC, asset, bundleOf, chunk, incompressibleText, pkg } from "./bundleFixtures";

const BOOT: string = `${SRC}/app/Boot.tsx`;
const SIGNED_IN_BRANCH: string = `${SRC}/app/signedInBranch.ts`;
const COGNITO_CONFIG: string = `${SRC}/lib/auth/cognitoAuthConfig.ts`;
const HTTP_API: string = `${SRC}/lib/api/HttpApi.ts`;
const HISTORY_SCREEN: string = `${SRC}/features/history/HistoryScreen.tsx`;

/** The shape of 15.2's build: one entry, a runtime it modulepreloads, and lazy chunks for start-up and the routes. */
function appBundle(): BundleLike {
  return bundleOf(
    chunk("assets/index-E.js", {
      isEntry: true,
      facadeModuleId: "/repo/frontend/index.html",
      moduleIds: [`${SRC}/main.tsx`, pkg("react-dom", "cjs/react-dom-client.production.js"), pkg("react-router")],
      imports: ["assets/rolldown-runtime-R.js"],
      dynamicImports: ["assets/Boot-B.js", "assets/signedInBranch-S.js", "assets/cognitoAuthConfig-C.js"],
      code: incompressibleText(20_000, 1),
    }),
    chunk("assets/rolldown-runtime-R.js", { moduleIds: ["\0rolldown/runtime.js"], code: incompressibleText(500, 2) }),
    chunk("assets/Boot-B.js", {
      isDynamicEntry: true,
      facadeModuleId: BOOT,
      moduleIds: [BOOT],
      imports: ["assets/index-E.js", "assets/rolldown-runtime-R.js"],
      code: incompressibleText(1_000, 3),
    }),
    chunk("assets/signedInBranch-S.js", {
      isDynamicEntry: true,
      facadeModuleId: SIGNED_IN_BRANCH,
      moduleIds: [SIGNED_IN_BRANCH, `${SRC}/features/home/HomeScreen.tsx`],
      imports: ["assets/index-E.js", "assets/query-Q.js"],
      dynamicImports: ["assets/HttpApi-H.js", "assets/HistoryScreen-Y.js"],
      code: incompressibleText(4_000, 4),
    }),
    chunk("assets/query-Q.js", { moduleIds: [pkg("@tanstack/query-core")], code: incompressibleText(3_000, 5) }),
    chunk("assets/cognitoAuthConfig-C.js", {
      isDynamicEntry: true,
      facadeModuleId: COGNITO_CONFIG,
      moduleIds: [COGNITO_CONFIG, pkg("amazon-cognito-identity-js", "es/index.js")],
      imports: ["assets/rolldown-runtime-R.js"],
      dynamicImports: ["assets/passkey-P.js"],
      code: incompressibleText(6_000, 6),
    }),
    chunk("assets/passkey-P.js", {
      isDynamicEntry: true,
      facadeModuleId: pkg("amazon-cognito-identity-js", "es/passkey.js"),
      moduleIds: [pkg("amazon-cognito-identity-js", "es/passkey.js")],
      code: incompressibleText(700, 7),
    }),
    chunk("assets/HttpApi-H.js", {
      isDynamicEntry: true,
      facadeModuleId: HTTP_API,
      moduleIds: [HTTP_API],
      imports: ["assets/schemas-Z.js"],
      code: incompressibleText(800, 8),
    }),
    chunk("assets/schemas-Z.js", {
      moduleIds: [pkg("zod", "v4/classic/schemas.js")],
      code: incompressibleText(5_000, 9),
    }),
    chunk("assets/HistoryScreen-Y.js", {
      isDynamicEntry: true,
      facadeModuleId: HISTORY_SCREEN,
      moduleIds: [HISTORY_SCREEN],
      imports: ["assets/index-E.js", "assets/WeekHeatmap-W.js"],
      code: incompressibleText(1_500, 10),
    }),
    chunk("assets/WeekHeatmap-W.js", { moduleIds: [`${SRC}/ui/WeekHeatmap.tsx`], code: incompressibleText(600, 11) }),
    asset("assets/index-D.css", `.a{color:red}${incompressibleText(2_000, 12)}`),
    asset("assets/extra-X.css", incompressibleText(300, 13)),
    asset("assets/inter-latin-wght-normal-F.woff2", new Uint8Array(Buffer.from(incompressibleText(40_000, 14)))),
    asset("assets/og-image.v1.png", new Uint8Array(Buffer.from(incompressibleText(30_000, 15)))),
    asset("index.html", `<!doctype html><script type="module" src="/assets/index-E.js"></script>`),
  );
}

/** The gzip size of each named file, from Node's zlib directly rather than through the module under test. */
function gzipOf(bundle: BundleLike, files: readonly string[]): number {
  return files.reduce((sum, file) => {
    const output = bundle[file];
    if (output === undefined) throw new Error(`fixture has no ${file}`);
    const content: string | Uint8Array = output.type === "chunk" ? output.code : output.source;
    return sum + gzipSync(content).byteLength;
  }, 0);
}

function sizes(homeRouteJs: number, landingJs: number, css: number): BundleSizes {
  return {
    homeRouteJs: { bytes: homeRouteJs, files: ["assets/index-E.js"] },
    landingJs: { bytes: landingJs, files: ["assets/index-E.js"] },
    css: { bytes: css, files: ["assets/index-D.css"] },
  };
}

describe("R25.1 Landing_Page JS before first paint", () => {
  it("counts the entry and the chunks it reaches through static imports, and no dynamic import", () => {
    const bundle: BundleLike = appBundle();
    const { landingJs } = measureBundle(bundle, { homeRouteModules: [SIGNED_IN_BRANCH] });
    const files: string[] = ["assets/index-E.js", "assets/rolldown-runtime-R.js"];
    expect(landingJs.files).toEqual(files);
    expect(landingJs.bytes).toBe(gzipOf(bundle, files));
  });

  it("follows static imports transitively and counts a chunk reached twice once", () => {
    const bundle: BundleLike = bundleOf(
      chunk("assets/index-E.js", { isEntry: true, imports: ["assets/vendor-V.js", "assets/shared-S.js"] }),
      chunk("assets/vendor-V.js", { imports: ["assets/shared-S.js"] }),
      chunk("assets/shared-S.js", { imports: ["assets/deep-D.js"] }),
      chunk("assets/deep-D.js"),
      chunk("assets/lazy-L.js", {
        isDynamicEntry: true,
        facadeModuleId: SIGNED_IN_BRANCH,
        moduleIds: [SIGNED_IN_BRANCH],
      }),
    );
    const { landingJs } = measureBundle(bundle, { homeRouteModules: [SIGNED_IN_BRANCH] });
    const files: string[] = ["assets/deep-D.js", "assets/index-E.js", "assets/shared-S.js", "assets/vendor-V.js"];
    expect(landingJs.files).toEqual(files);
    expect(landingJs.bytes).toBe(gzipOf(bundle, files));
  });

  it("fails when the bundle has no entry chunk or more than one", () => {
    const lazy = chunk("assets/lazy-L.js", { facadeModuleId: SIGNED_IN_BRANCH, moduleIds: [SIGNED_IN_BRANCH] });
    expect(() => measureBundle(bundleOf(lazy), { homeRouteModules: [SIGNED_IN_BRANCH] })).toThrow(/entry/);
    const twoEntries: BundleLike = bundleOf(
      chunk("assets/index-E.js", { isEntry: true }),
      chunk("assets/other-O.js", { isEntry: true }),
      lazy,
    );
    expect(() => measureBundle(twoEntries, { homeRouteModules: [SIGNED_IN_BRANCH] })).toThrow(/entry/);
  });

  it("fails when a chunk imports a file the bundle doesn't hold", () => {
    const bundle: BundleLike = bundleOf(
      chunk("assets/index-E.js", { isEntry: true, moduleIds: [SIGNED_IN_BRANCH], imports: ["assets/missing-M.js"] }),
    );
    expect(() => measureBundle(bundle, { homeRouteModules: [SIGNED_IN_BRANCH] })).toThrow(/assets\/missing-M\.js/);
  });
});

describe("R25.1 Home-route JS", () => {
  it("adds the Home route's lazy chunk and its static imports to the Landing_Page set", () => {
    const bundle: BundleLike = appBundle();
    const { homeRouteJs } = measureBundle(bundle, { homeRouteModules: [SIGNED_IN_BRANCH] });
    // Not HttpApi or HistoryScreen, which signedInBranch only imports dynamically, nor any other lazy chunk.
    const files: string[] = [
      "assets/index-E.js",
      "assets/query-Q.js",
      "assets/rolldown-runtime-R.js",
      "assets/signedInBranch-S.js",
    ];
    expect(homeRouteJs.files).toEqual(files);
    expect(homeRouteJs.bytes).toBe(gzipOf(bundle, files));
  });

  it("adds every named module's chunk with its static imports, each file once", () => {
    const bundle: BundleLike = appBundle();
    const { homeRouteJs } = measureBundle(bundle, {
      homeRouteModules: [BOOT, SIGNED_IN_BRANCH, COGNITO_CONFIG, HTTP_API],
    });
    // passkey (the Auth_Library's own lazy chunk), HistoryScreen and WeekHeatmap stay out.
    const files: string[] = [
      "assets/Boot-B.js",
      "assets/HttpApi-H.js",
      "assets/cognitoAuthConfig-C.js",
      "assets/index-E.js",
      "assets/query-Q.js",
      "assets/rolldown-runtime-R.js",
      "assets/schemas-Z.js",
      "assets/signedInBranch-S.js",
    ];
    expect(homeRouteJs.files).toEqual(files);
    expect(homeRouteJs.bytes).toBe(gzipOf(bundle, files));
  });

  it("finds a named module by the chunk that holds it, adding nothing when that chunk is already counted", () => {
    const bundle: BundleLike = appBundle();
    const { homeRouteJs, landingJs } = measureBundle(bundle, { homeRouteModules: [`${SRC}/main.tsx`] });
    expect(homeRouteJs).toEqual(landingJs);
  });

  it("fails when a named module is in no chunk, so a renamed or inlined route can't drop out of the count", () => {
    expect(() => measureBundle(appBundle(), { homeRouteModules: [`${SRC}/app/NoSuchRoute.tsx`] })).toThrow(
      /NoSuchRoute\.tsx/,
    );
  });

  it("fails when no Home route module is named", () => {
    expect(() => measureBundle(appBundle(), { homeRouteModules: [] })).toThrow(/Home/);
  });
});

describe("R25.2 CSS", () => {
  it("sums every emitted .css file and nothing else", () => {
    const bundle: BundleLike = appBundle();
    const { css } = measureBundle(bundle, { homeRouteModules: [SIGNED_IN_BRANCH] });
    const files: string[] = ["assets/extra-X.css", "assets/index-D.css"];
    expect(css.files).toEqual(files);
    expect(css.bytes).toBe(gzipOf(bundle, files));
  });

  it("is zero files and zero bytes when the build emits no CSS", () => {
    const bundle: BundleLike = bundleOf(
      chunk("assets/index-E.js", { isEntry: true, moduleIds: [SIGNED_IN_BRANCH] }),
      asset("assets/font-F.woff2", new Uint8Array([1, 2, 3])),
    );
    expect(measureBundle(bundle, { homeRouteModules: [SIGNED_IN_BRANCH] }).css).toEqual({ bytes: 0, files: [] });
  });
});

describe("R25.1 R25.2 budgets", () => {
  it("are 210 kB, 130 kB and 30 kB gzip, in bytes of 1,000", () => {
    // Raised once from 200 and 90 kB at 16.4 (your decision, recorded in R25.1 and the design's budget table).
    expect(BUDGETS).toEqual({ homeRouteJs: 210_000, landingJs: 130_000, css: 30_000 });
  });

  it("pass at each limit", () => {
    expect(checkBudgets(sizes(210_000, 130_000, 30_000))).toEqual([]);
    expect(() => assertWithinBudgets(sizes(210_000, 130_000, 30_000))).not.toThrow();
  });

  it("fail one byte above the Home-route JS limit", () => {
    const violations = checkBudgets(sizes(210_001, 130_000, 30_000));
    expect(violations.map((v) => [v.budget, v.bytes, v.limit])).toEqual([["homeRouteJs", 210_001, 210_000]]);
    expect(violations[0]?.message).toMatch(/Home-route JS.*210\.00 kB.*210 kB.*R25\.1/);
  });

  it("fail one byte above the Landing_Page JS limit", () => {
    const violations = checkBudgets(sizes(210_000, 130_001, 30_000));
    expect(violations.map((v) => [v.budget, v.bytes, v.limit])).toEqual([["landingJs", 130_001, 130_000]]);
    expect(violations[0]?.message).toMatch(/Landing_Page JS.*130\.00 kB.*130 kB.*R25\.1/);
  });

  it("fail one byte above the CSS limit", () => {
    const violations = checkBudgets(sizes(210_000, 130_000, 30_001));
    expect(violations.map((v) => [v.budget, v.bytes, v.limit])).toEqual([["css", 30_001, 30_000]]);
    expect(violations[0]?.message).toMatch(/CSS.*30\.00 kB.*30 kB.*R25\.2/);
  });

  it("report every budget exceeded, and the size check fails naming each", () => {
    const over: BundleSizes = sizes(250_000, 140_000, 31_000);
    expect(checkBudgets(over).map((v) => v.budget)).toEqual(["homeRouteJs", "landingJs", "css"]);
    expect(() => assertWithinBudgets(over)).toThrow(/Home-route JS[\s\S]*Landing_Page JS[\s\S]*CSS/);
  });

  it("pass the build 16.4 measured: Home-route JS 200.38 kB, Landing_Page JS 123.61 kB, CSS 6.68 kB gzip", () => {
    // The figures behind the one budget revision (tasks.md 16.4). Both JS sizes are under their new limits by less than 10 kB.
    expect(checkBudgets(sizes(200_380, 123_610, 6_680))).toEqual([]);
  });

  it("can be checked against other limits", () => {
    const limits = { homeRouteJs: 100, landingJs: 50, css: 10 };
    expect(checkBudgets(sizes(100, 50, 10), limits)).toEqual([]);
    expect(checkBudgets(sizes(101, 51, 11), limits).map((v) => v.limit)).toEqual([100, 50, 10]);
  });
});

describe("R25.1 R25.2 the gzip measurement uses the real gzip of the emitted file content", () => {
  it("is Node's gzip size of a string, encoded as UTF-8", () => {
    const text: string = `const courts = "Highbury £5 · ✓";${incompressibleText(1_000, 21)}`;
    expect(gzipSize(text)).toBe(gzipSync(Buffer.from(text, "utf8")).byteLength);
  });

  it("is Node's gzip size of bytes", () => {
    const bytes: Uint8Array = new Uint8Array(Buffer.from(incompressibleText(2_000, 22)));
    expect(gzipSize(bytes)).toBe(gzipSync(bytes).byteLength);
  });

  it("passes a 300 kB entry that gzips small, so it measures compressed and not raw size", () => {
    const bundle: BundleLike = bundleOf(
      chunk("assets/index-E.js", { isEntry: true, moduleIds: [SIGNED_IN_BRANCH], code: "a".repeat(300_000) }),
    );
    const measured: BundleSizes = measureBundle(bundle, { homeRouteModules: [SIGNED_IN_BRANCH] });
    expect(measured.landingJs.bytes).toBe(gzipSync("a".repeat(300_000)).byteLength);
    expect(() => assertWithinBudgets(measured)).not.toThrow();
  });

  it("fails a 180 kB entry that gzip can't shrink below 130 kB, so it doesn't assume a compression ratio", () => {
    const code: string = incompressibleText(180_000, 23);
    const bundle: BundleLike = bundleOf(
      chunk("assets/index-E.js", { isEntry: true, moduleIds: [SIGNED_IN_BRANCH], code }),
    );
    const measured: BundleSizes = measureBundle(bundle, { homeRouteModules: [SIGNED_IN_BRANCH] });
    expect(measured.landingJs.bytes).toBe(gzipSync(code).byteLength);
    expect(measured.landingJs.bytes).toBeGreaterThan(130_000);
    expect(() => assertWithinBudgets(measured)).toThrow(/Landing_Page JS/);
  });

  it("measures each file on its own, as the CDN compresses each response", () => {
    const parts: string[] = [incompressibleText(3_000, 24), incompressibleText(3_000, 25)];
    const bundle: BundleLike = bundleOf(
      chunk("assets/index-E.js", {
        isEntry: true,
        moduleIds: [SIGNED_IN_BRANCH],
        imports: ["assets/b-B.js"],
        code: parts[0],
      }),
      chunk("assets/b-B.js", { code: parts[1] }),
    );
    const { landingJs } = measureBundle(bundle, { homeRouteModules: [SIGNED_IN_BRANCH] });
    expect(landingJs.bytes).toBe(gzipSync(parts[0] ?? "").byteLength + gzipSync(parts[1] ?? "").byteLength);
  });
});
