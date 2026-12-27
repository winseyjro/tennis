// R22.1 / D2: the domain imports only the domain. The layer rules (.dependency-cruiser.cjs) only forbid the AWS SDK
// and Powertools in domain/, so they would still let a domain file import `zod`, a `node:` module or an application
// file. This source scan closes that gap without a new depcruise rule. It reuses sourceScan.ts, so comments and
// strings never count, and value imports, type imports, `export … from`, require() and import() all do: a type-only
// import still couples the domain to whatever declares the type.
import { type ModuleImport, moduleImports, readSrc, srcFiles } from "./sourceScan";

const DOMAIN: string = "domain";

const DOMAIN_FILES: string[] = srcFiles().filter((f: string) => f.startsWith(`${DOMAIN}/`));

/**
 * Every import of a domain file whose target isn't under backend/src/domain/, as "file:line → target". Package
 * specifiers ("zod", "node:fs") are never under it, and a relative specifier that leaves the folder resolves to a
 * target outside it ("application/…", or "../test/…" for one that leaves backend/src).
 */
function nonDomainImports(relativePath: string, text: string): string[] {
  return moduleImports(relativePath, text)
    .filter((i: ModuleImport) => !i.target.startsWith(`${DOMAIN}/`))
    .map((i: ModuleImport) => `${relativePath}:${i.line} → ${i.target}`);
}

// The helper must catch each kind of import the rule is about, or an empty result below would prove nothing.
describe("R22.1 the domain import check reports what it must", () => {
  const file: string = "domain/slots/Example.ts";

  it.each([
    ['import { z } from "zod";', "zod"],
    ['import type { ZodType } from "zod";', "zod"],
    ['import { readFileSync } from "node:fs";', "node:fs"],
    ['import path from "path";', "path"],
    ['import type { Clock } from "../../application/ports/Clock";', "application/ports/Clock"],
    ['export { SlotRepository } from "../../application/ports/SlotRepository";', "application/ports/SlotRepository"],
    ['import "../../config/env";', "config/env"],
    ['const fs = require("node:fs");', "node:fs"],
    ['void import("@aws-sdk/client-dynamodb");', "@aws-sdk/client-dynamodb"],
    ['import { x } from "../../../test/fakes/x";', "../test/fakes/x"],
  ] as const)("reports %s", (text: string, target: string) => {
    expect(nonDomainImports(file, text)).toEqual([`${file}:1 → ${target}`]);
  });

  it.each([
    'import { CourtId } from "../courts/CourtId";',
    'import { SlotId } from "./SlotId";',
    'import type { LondonDate } from "../shared/LondonDate.js";',
    'export { ValidationError } from "../shared/errors";',
    '// import { z } from "zod";\nconst s = "import fs from \'node:fs\'";',
  ])("accepts %s", (text: string) => {
    expect(nonDomainImports(file, text)).toEqual([]);
  });

  // A sibling folder whose name starts with "domain" is not the domain.
  it("does not treat backend/src/domain-extra/ as the domain", () => {
    expect(nonDomainImports(file, 'import { x } from "../../domain-extra/x";')).toEqual([
      `${file}:1 → domain-extra/x`,
    ]);
  });
});

describe("R22.1 every file under backend/src/domain/ imports only files under backend/src/domain/ (D2)", () => {
  // Guards against a scan that silently finds no files (for example after a folder move).
  it("scans the domain files", () => {
    expect(DOMAIN_FILES).toEqual(
      expect.arrayContaining([
        "domain/courts/CourtCatalogue.ts",
        "domain/shared/LondonDate.ts",
        "domain/slots/SlotChangeDetector.ts",
      ]),
    );
  });

  it("has no import of a package, a node: module or a file outside domain/", () => {
    const offenders: string[] = DOMAIN_FILES.flatMap((f: string) => nonDomainImports(f, readSrc(f)));
    expect(offenders).toEqual([]);
  });
});
