/**
 * @jest-environment node
 */
// The auth shipped-code check of the Vite build (S10 R6.3, design D29 check 2), over fixture bundle metadata and a
// fixture module graph in the shape of Rollup's `this.getModuleInfo`.
//
// What is checked (16.3's definitions, recorded in tasks.md): start from every bundled module under
// `frontend/src/lib/auth/`, follow `importedIds` and `dynamicallyImportedIds` through any module, and collect the
// package of each bundled `node_modules` module reached. A module counts as bundled when some chunk's `moduleIds`
// holds it. R6.1 lets lib/auth import React, so `react` imported straight from a lib/auth module is neither
// followed nor counted; React reached any other way is.
import {
  SHIPPED_AUTH_PACKAGES,
  assertAuthPackages,
  findAuthPackages,
  packageOf,
} from "../../../scripts/checks/authPackages";
import type { BundleLike } from "../../../scripts/checks/bundle";
import { AUTH_DIR, SRC, bundleOf, chunk, moduleGraph, pkg } from "./bundleFixtures";

const AUTH_PROVIDER: string = `${AUTH_DIR}/AuthProvider.tsx`;
const LOAD_AUTH: string = `${AUTH_DIR}/loadAuthService.ts`;
const COGNITO_CONFIG: string = `${AUTH_DIR}/cognitoAuthConfig.ts`;
const COGNITO_SERVICE: string = `${AUTH_DIR}/CognitoAuthService.ts`;
const MAIN: string = `${SRC}/main.tsx`;
const LIBRARY: string = pkg("amazon-cognito-identity-js", "es/index.js");
const REACT: string = pkg("react", "index.js");
const REACT_JSX: string = pkg("react", "jsx-runtime.js");
const REACT_DOM: string = pkg("react-dom", "client.js");
const SHA256: string = pkg("@aws-crypto/sha256-js", "build/module/index.js");
const UTF8: string = pkg("@aws-sdk/util-utf8-browser", "dist-es/index.js");
const BUFFER_FROM: string = pkg("@smithy/util-buffer-from", "dist-es/index.js");
const TSLIB: string = pkg("tslib", "tslib.es6.mjs");
const PRELOAD_HELPER: string = "\0vite/preload-helper.js";

type Edges = Parameters<typeof moduleGraph>[0];

/** Today's auth graph: AuthProvider uses React; the Auth_Library is behind a dynamic import, with its AWS deps. */
const TODAY: Edges = {
  [MAIN]: { imports: [REACT_DOM, AUTH_PROVIDER, LOAD_AUTH] },
  [REACT_DOM]: { imports: [REACT, pkg("scheduler")] },
  [AUTH_PROVIDER]: { imports: [REACT, REACT_JSX, `${AUTH_DIR}/AuthService.ts`] },
  [LOAD_AUTH]: { imports: [PRELOAD_HELPER], dynamicImports: [COGNITO_CONFIG] },
  [COGNITO_CONFIG]: { imports: [LIBRARY, COGNITO_SERVICE] },
  [COGNITO_SERVICE]: { imports: [LIBRARY, `${AUTH_DIR}/AuthService.ts`] },
  [LIBRARY]: { imports: [SHA256, TSLIB] },
  [SHA256]: { imports: [UTF8, TSLIB] },
  [UTF8]: { imports: [BUFFER_FROM] },
};

/** One chunk per group, so every module in the graph is bundled unless a test leaves it out. */
function bundleWith(...moduleIds: readonly string[]): BundleLike {
  return bundleOf(chunk("assets/index-E.js", { isEntry: true, moduleIds }));
}

function allModules(edges: Edges): string[] {
  const targets: string[] = Object.values(edges).flatMap((e) => [...(e.imports ?? []), ...(e.dynamicImports ?? [])]);
  return [...new Set([...Object.keys(edges), ...targets])];
}

function check(edges: Edges, bundle: BundleLike = bundleWith(...allModules(edges))) {
  return findAuthPackages({ bundle, getModuleInfo: moduleGraph(edges), authDir: AUTH_DIR });
}

function assertCheck(edges: Edges, bundle: BundleLike = bundleWith(...allModules(edges))): void {
  assertAuthPackages({ bundle, getModuleInfo: moduleGraph(edges), authDir: AUTH_DIR });
}

describe("R6.3 the allowlist", () => {
  it("is the Auth_Library, @aws-crypto/*, @aws-sdk/*, @smithy/* and tslib", () => {
    expect(SHIPPED_AUTH_PACKAGES).toEqual([
      "amazon-cognito-identity-js",
      "@aws-crypto/*",
      "@aws-sdk/*",
      "@smithy/*",
      "tslib",
    ]);
  });
});

describe("R6.3 packageOf", () => {
  it.each([
    [pkg("amazon-cognito-identity-js", "es/index.js"), "amazon-cognito-identity-js"],
    [pkg("@aws-crypto/sha256-js", "build/index.js"), "@aws-crypto/sha256-js"],
    ["/repo/node_modules/@aws-crypto/sha256-js/node_modules/tslib/tslib.es6.mjs", "tslib"],
    ["/repo/node_modules/.pnpm/buffer@6.0.3/node_modules/buffer/index.js", "buffer"],
    ["\0/repo/node_modules/js-cookie/index.js?commonjs-exports", "js-cookie"],
  ])("%s is in %s", (id, name) => {
    expect(packageOf(id)).toBe(name);
  });

  it.each([`${AUTH_DIR}/AuthService.ts`, PRELOAD_HELPER, "\0rolldown/runtime.js", "/repo/frontend/index.html"])(
    "%s is in no package",
    (id) => {
      expect(packageOf(id)).toBeNull();
    },
  );
});

describe("R6.3 the auth shipped-code check", () => {
  it("passes today's graph and lists the packages lib/auth ships, not those reached only from main.tsx", () => {
    // react-dom and scheduler come from main.tsx, never from lib/auth; AuthProvider's React import is R6.1's.
    expect(check(TODAY)).toEqual({
      packages: [
        "@aws-crypto/sha256-js",
        "@aws-sdk/util-utf8-browser",
        "@smithy/util-buffer-from",
        "amazon-cognito-identity-js",
        "tslib",
      ],
      disallowed: [],
    });
    expect(() => assertCheck(TODAY)).not.toThrow();
  });

  it("fails when the Auth_Library bundles a package outside the list, naming it and R6.3", () => {
    const edges: Edges = { ...TODAY, [LIBRARY]: { imports: [SHA256, TSLIB, pkg("buffer")] } };
    expect(check(edges).disallowed).toEqual(["buffer"]);
    expect(() => assertCheck(edges)).toThrow(/R6\.3[\s\S]*buffer/);
  });

  it("fails for a package reached through an allowed one", () => {
    const edges: Edges = { ...TODAY, [BUFFER_FROM]: { imports: [pkg("is-buffer")] } };
    expect(check(edges).disallowed).toEqual(["is-buffer"]);
    expect(() => assertCheck(edges)).toThrow(/is-buffer/);
  });

  it("fails for a package reached only through a dynamic import", () => {
    const edges: Edges = { ...TODAY, [LIBRARY]: { imports: [SHA256, TSLIB], dynamicImports: [pkg("js-cookie")] } };
    expect(check(edges).disallowed).toEqual(["js-cookie"]);
  });

  it("fails for a package a lib/auth module imports straight, other than React", () => {
    const edges: Edges = { ...TODAY, [COGNITO_SERVICE]: { imports: [LIBRARY, pkg("jwt-decode")] } };
    expect(check(edges).disallowed).toEqual(["jwt-decode"]);
  });

  it("fails for React when the Auth_Library brings it in, since only lib/auth's own React import is allowed", () => {
    const edges: Edges = { ...TODAY, [LIBRARY]: { imports: [SHA256, TSLIB, REACT] } };
    expect(check(edges).disallowed).toEqual(["react"]);
  });

  it("fails for a package reached through an app module lib/auth imports", () => {
    const helper: string = `${SRC}/app/helper.ts`;
    const edges: Edges = {
      ...TODAY,
      [AUTH_PROVIDER]: { imports: [REACT, helper] },
      [helper]: { imports: [pkg("zod")] },
    };
    expect(check(edges).disallowed).toEqual(["zod"]);
  });

  it("matches scopes and names exactly", () => {
    const lookalikes: string[] = [
      pkg("@aws-cryptox/sha256"),
      pkg("aws-sdk"),
      pkg("amazon-cognito-identity-js-extra"),
      pkg("tslib-extra"),
      pkg("@smithy-fork/types"),
    ];
    const edges: Edges = { ...TODAY, [LIBRARY]: { imports: [SHA256, TSLIB, pkg("@smithy/types"), ...lookalikes] } };
    expect(check(edges).disallowed).toEqual([
      "@aws-cryptox/sha256",
      "@smithy-fork/types",
      "amazon-cognito-identity-js-extra",
      "aws-sdk",
      "tslib-extra",
    ]);
    expect(check(edges).packages).toContain("@smithy/types");
  });

  it("counts only bundled modules, but walks through a module the build left out", () => {
    // js-cookie's index is tree-shaken away but its lib file ships; buffer is imported but ships no code.
    const cookieIndex: string = pkg("js-cookie", "index.js");
    const cookieLib: string = pkg("js-cookie", "lib/cookie.js");
    const edges: Edges = {
      ...TODAY,
      [LIBRARY]: { imports: [SHA256, TSLIB, cookieIndex, pkg("buffer")] },
      [cookieIndex]: { imports: [cookieLib] },
    };
    const bundled: string[] = allModules(edges).filter((id) => id !== cookieIndex && id !== pkg("buffer"));
    expect(check(edges, bundleWith(...bundled)).disallowed).toEqual(["js-cookie"]);
  });

  it("finds lib/auth modules in any chunk, and not in a folder that only starts with the same name", () => {
    const sibling: string = `${SRC}/lib/auth-extra/thing.ts`;
    const edges: Edges = { ...TODAY, [sibling]: { imports: [pkg("left-pad")] } };
    const bundle: BundleLike = bundleOf(
      chunk("assets/index-E.js", {
        isEntry: true,
        moduleIds: [MAIN, REACT_DOM, REACT, AUTH_PROVIDER, LOAD_AUTH, sibling],
      }),
      chunk("assets/cognitoAuthConfig-C.js", {
        isDynamicEntry: true,
        facadeModuleId: COGNITO_CONFIG,
        moduleIds: [COGNITO_CONFIG, COGNITO_SERVICE, LIBRARY, SHA256, UTF8, BUFFER_FROM, TSLIB, pkg("left-pad")],
      }),
    );
    expect(check(edges, bundle)).toEqual({
      packages: [
        "@aws-crypto/sha256-js",
        "@aws-sdk/util-utf8-browser",
        "@smithy/util-buffer-from",
        "amazon-cognito-identity-js",
        "tslib",
      ],
      disallowed: [],
    });
  });

  it("ends on an import cycle", () => {
    const edges: Edges = { ...TODAY, [UTF8]: { imports: [BUFFER_FROM, SHA256] }, [BUFFER_FROM]: { imports: [UTF8] } };
    expect(check(edges).disallowed).toEqual([]);
  });

  it("fails when the bundle holds no lib/auth module, so a wrong authDir can't pass silently", () => {
    expect(() =>
      assertAuthPackages({ bundle: bundleWith(MAIN, REACT_DOM), getModuleInfo: moduleGraph(TODAY), authDir: AUTH_DIR }),
    ).toThrow(/lib\/auth/);
  });
});
