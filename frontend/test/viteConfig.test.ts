// The Vite dev server's index.html (S10 R24.2). The CSP <meta> is added to production builds only, because the dev
// server injects inline styles and scripts that S09's policy would block; frontend/test/build/indexHtml.test.ts checks
// the built files hold it.
//
// This lives in the frontend Jest project, not frontend-build: it reads index.html and vite.config.ts through the dev
// server and needs no build, so it runs in verify's `unit` step like the other source tests. Vite is ESM only, which
// Jest's CommonJS runtime can't load, so a Node child process starts the dev server in middleware mode (no port, no
// HMR socket), asks it to transform index.html with the real config's plugins, and prints the result.
import { execFileSync } from "node:child_process";
import { join } from "node:path";

const FRONTEND_DIR: string = join(__dirname, "..");
const CSP_PLACEHOLDER: string = "{{CONTENT_SECURITY_POLICY}}";

const TRANSFORM_SCRIPT: string = `
import { readFileSync } from "node:fs";
import { createServer } from "vite";
const server = await createServer({
  root: process.cwd(),
  configFile: "vite.config.ts",
  logLevel: "silent",
  server: { middlewareMode: true, hmr: false, ws: false },
});
try {
  process.stdout.write(await server.transformIndexHtml("/", readFileSync("index.html", "utf8")));
} finally {
  await server.close();
}
`;

function devServerIndexHtml(): string {
  return execFileSync(process.execPath, ["--input-type=module", "-e", TRANSFORM_SCRIPT], {
    cwd: FRONTEND_DIR,
    encoding: "utf8",
    timeout: 60_000,
  });
}

describe("R24.2 the Vite dev server", () => {
  it("serves index.html without a CSP <meta> or the Csp_Placeholder", () => {
    const html: string = devServerIndexHtml();
    const page: Document = new DOMParser().parseFromString(html, "text/html");
    // The dev transform ran with the config's plugins: Vite injects its client only when serving.
    expect(page.querySelector('script[type="module"][src="/@vite/client"]')).not.toBeNull();
    const csp: string[] = Array.from(page.querySelectorAll("meta[http-equiv]"))
      .filter((meta: Element) => meta.getAttribute("http-equiv")?.toLowerCase() === "content-security-policy")
      .map((meta: Element) => meta.outerHTML);
    expect(csp).toEqual([]);
    expect(html).not.toContain(CSP_PLACEHOLDER);
  }, 60_000);
});
