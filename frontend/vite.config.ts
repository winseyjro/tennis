import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";
import { assertAuthPackages } from "./scripts/checks/authPackages";
import { assertWithinBudgets, kB, measureBundle, type BundleSizes } from "./scripts/checks/sizeBudget";

/** S09's literal, which S09's renderIndexHtml replaces with the stage's policy at deploy time (D24). */
const CSP_PLACEHOLDER: string = "{{CONTENT_SECURITY_POLICY}}";
const CHARSET_META: RegExp = /<meta\s+charset=["']?[\w-]+["']?\s*\/?>/gi;
/** The hand-made static files (D23); public/ also holds the dev-only config.json, which must not ship. */
const PUBLIC_ASSETS_DIR: string = join(__dirname, "public", "assets");
const SRC_DIR: string = join(__dirname, "src");
const AUTH_DIR: string = join(SRC_DIR, "lib", "auth");

/**
 * Adds the CSP <meta> with S09's placeholder straight after <meta charset> (R24.1). A CSP <meta> governs only what
 * follows it, so nothing else may come first. Build only (R24.2): the dev server injects inline scripts and styles the
 * policy would block. The prerender step derives every other HTML file from this output, so they all carry it.
 */
function cspMeta(): Plugin {
  return {
    name: "courtping:csp-meta",
    apply: "build",
    transformIndexHtml: {
      order: "post",
      handler(html: string): string {
        const charsets: number = (html.match(CHARSET_META) ?? []).length;
        if (charsets !== 1) throw new Error(`index.html has ${charsets} <meta charset> elements, expected 1`);
        // S09's renderIndexHtml requires the placeholder exactly once.
        if (html.includes(CSP_PLACEHOLDER)) throw new Error(`index.html already holds ${CSP_PLACEHOLDER}`);
        return html.replace(
          CHARSET_META,
          (charset: string) => `${charset}\n  <meta http-equiv="Content-Security-Policy" content="${CSP_PLACEHOLDER}" />`,
        );
      },
    },
  };
}

/**
 * Emits public/assets/ into dist/assets/ byte for byte. Vite's own public copy is off, because it would also ship
 * public/config.json (written by `npm run config:dev`), and dist/ must hold only the deployable files (R25.4). The
 * dev server still serves public/, config.json included.
 */
function publicAssets(): Plugin {
  return {
    name: "courtping:public-assets",
    apply: "build",
    generateBundle(): void {
      const files = readdirSync(PUBLIC_ASSETS_DIR, { recursive: true, withFileTypes: true }).filter((entry) =>
        entry.isFile(),
      );
      for (const entry of files) {
        const path: string = join(entry.parentPath, entry.name);
        const fileName: string = `assets/${path.slice(PUBLIC_ASSETS_DIR.length + 1).split("\\").join("/")}`;
        this.emitFile({ type: "asset", fileName, source: readFileSync(path) });
      }
    },
  };
}

/** The modules a cold load of /home fetches after the entry (design "Performance budgets": React, router, Query, Zod, auth library). */
const HOME_ROUTE_MODULES: readonly string[] = [
  "app/Boot.tsx",
  "app/clients.ts",
  "app/signedInBranch.ts",
  "lib/auth/cognitoAuthConfig.ts",
  "lib/api/HttpApi.ts",
].map((path: string) => join(SRC_DIR, path));

/**
 * The build's two checks. The auth check (R6.3) needs Rolldown's module graph, which only `generateBundle` has. The
 * size check (R25.1, R25.2) needs the chunk graph, and dist/ holds no manifest (R25.4), so it reads the same bundle in
 * `writeBundle`, once every other plugin has added its files.
 */
function buildChecks(): Plugin {
  return {
    name: "courtping:build-checks",
    apply: "build",
    generateBundle(_options, bundle): void {
      try {
        assertAuthPackages({ bundle, getModuleInfo: (id: string) => this.getModuleInfo(id), authDir: AUTH_DIR });
      } catch (error: unknown) {
        this.error(error instanceof Error ? error.message : String(error));
      }
    },
    writeBundle(_options, bundle): void {
      const sizes: BundleSizes = measureBundle(bundle, { homeRouteModules: HOME_ROUTE_MODULES });
      this.info(
        `size check: Home-route JS ${kB(sizes.homeRouteJs.bytes)} kB, Landing_Page JS ${kB(sizes.landingJs.bytes)} kB, ` +
        `CSS ${kB(sizes.css.bytes)} kB (gzip)`,
      );
      try {
        assertWithinBudgets(sizes);
      } catch (error: unknown) {
        this.error(error instanceof Error ? error.message : String(error));
      }
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), cspMeta(), publicAssets(), buildChecks()],
  server: {
    // Dev CORS on the API allows exactly http://localhost:5173 (S07 D21), so another port would fail every request.
    port: 5173,
    strictPort: true,
  },
  build: {
    outDir: "dist",
    // S09 deploys only assets/ (immutable) plus the HTML entry (D23), so every built file but the HTML goes here.
    assetsDir: "assets",
    emptyOutDir: true,
    copyPublicDir: false,
    rolldownOptions: {
      // R24.5. Vite 8 minifies with Oxc and drops `esbuild.drop` and `esbuild.pure` when it converts the esbuild
      // options, and Oxc's `dropConsole` would also remove console.warn and console.error. Marking these two pure lets Rolldown's tree-shaking remove
      // every call whose result is unused, which is every call.
      treeshake: { manualPureFunctions: ["console.log", "console.debug"] },
    },
  },
});
