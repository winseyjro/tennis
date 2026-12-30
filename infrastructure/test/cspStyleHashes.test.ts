// S10 R24.7, R24.8 and D43: React Aria injects two fixed <style> blocks at run time, and the CSP allows exactly those by
// SHA-256 hash, with no 'unsafe-inline'. The texts are read from the react-aria the frontend resolves, from the ESM
// build Vite bundles, and hashed here, so a react-aria upgrade that changes either text, or adds a third injected
// <style>, fails this test rather than the live site. React Aria skips both injections under NODE_ENV=test, so the
// frontend's component tests can't see them.
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { contentSecurityPolicy } from "../lib/constructs/webContent";

const FRONTEND_DIR: string = path.resolve(__dirname, "..", "..", "frontend");

/** The installed react-aria package directory, resolved the way the frontend's bundler resolves it. */
const REACT_ARIA_DIR: string = path.dirname(require.resolve("react-aria/package.json", { paths: [FRONTEND_DIR] }));

/** The two modules that inject a <style>: usePress (touch-action) and usePreventScroll (overscroll-behavior). */
const INJECTING_MODULES: readonly string[] = [
  path.join("dist", "private", "interactions", "usePress.mjs"),
  path.join("dist", "private", "overlays", "usePreventScroll.mjs"),
];

const CREATE_STYLE = /createElement\(\s*(['"`])style\1\s*\)/g;

function esmFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory()
      ? esmFiles(path.join(dir, entry.name))
      : entry.name.endsWith(".mjs")
        ? [path.join(dir, entry.name)]
        : [],
  );
}

/**
 * The text a module assigns to `style.textContent`, as the browser sees it: each `${name}` is replaced by the
 * module's `const name = '<value>'`, and `.trim()` applied when the source calls it.
 */
function injectedStyleText(source: string): string {
  const assignments = [...source.matchAll(/\.textContent\s*=\s*`([^`]*)`(\.trim\(\))?/g)];
  expect(assignments).toHaveLength(1);
  const [, template = "", trim] = assignments[0] ?? [];
  const text: string = template.replace(/\$\{\s*([\w$]+)\s*\}/g, (_whole: string, name: string): string => {
    const escaped: string = name.replace(/\$/g, "\\$");
    const value: string | undefined = new RegExp(`const ${escaped} = '([^']*)';`).exec(source)?.[1];
    if (value === undefined) throw new Error(`no string constant ${name} in the module`);
    return value;
  });
  return trim === undefined ? text : text.trim();
}

const hashSource = (text: string): string => `'sha256-${createHash("sha256").update(text, "utf8").digest("base64")}'`;

const POLICY: string = contentSecurityPolicy({
  apiOrigin: "https://abc123.execute-api.eu-west-2.amazonaws.com",
  region: "eu-west-2",
});

function directive(name: string): string[] {
  const found: string | undefined = POLICY.split("; ").find((part: string) => part.split(" ")[0] === name);
  if (found === undefined) throw new Error(`the policy has no ${name}`);
  return found.split(" ").slice(1);
}

describe("R24.7 the CSP allows React Aria's injected <style> blocks by hash", () => {
  it("only usePress and usePreventScroll create a <style> element in react-aria's ESM build", () => {
    const creating: string[] = esmFiles(path.join(REACT_ARIA_DIR, "dist"))
      .filter((file: string) => (readFileSync(file, "utf8").match(CREATE_STYLE) ?? []).length > 0)
      .map((file: string) => path.relative(REACT_ARIA_DIR, file))
      .sort();
    expect(creating).toEqual([...INJECTING_MODULES].sort());
  });

  it.each(INJECTING_MODULES)("style-src holds the SHA-256 of the text %s injects", (module: string) => {
    const source: string = readFileSync(path.join(REACT_ARIA_DIR, module), "utf8");
    expect(source.match(CREATE_STYLE)).toHaveLength(1);
    const text: string = injectedStyleText(source);
    expect(text).toMatch(/^@layer \{[\s\S]*\}$/);
    expect(directive("style-src")).toContain(hashSource(text));
  });

  it("style-src is 'self' and the two hashes, with no 'unsafe-inline', and no style-src-elem or style-src-attr", () => {
    const hashes: string[] = INJECTING_MODULES.map((module: string) =>
      hashSource(injectedStyleText(readFileSync(path.join(REACT_ARIA_DIR, module), "utf8"))),
    );
    expect(directive("style-src")).toEqual(["'self'", ...hashes]);
    expect(POLICY).not.toMatch(/style-src-(elem|attr)/);
    expect(POLICY).not.toContain("'unsafe-inline'");
  });

  it("R24.8 script-src stays 'self' alone: no 'unsafe-eval', which Zod's jitless config makes unnecessary", () => {
    expect(directive("script-src")).toEqual(["'self'"]);
    expect(POLICY).not.toContain("'unsafe-eval'");
  });
});
