// Layout rules that dependency-cruiser can't express (8.3): what an entry file may contain, where the court-check
// message contract and the Powertools Logger live, and who reads process.env. Each check is a source scan with the
// TypeScript compiler (sourceScan.ts), so comments and strings don't count.
import path from "node:path";
import {
  declaredNames,
  type ImportedName,
  type ModuleImport,
  moduleImports,
  nonImportStatements,
  processEnvLines,
  readSrc,
  resolveTarget,
  srcFiles,
} from "./sourceScan";

interface EntryLayout {
  /** The TennisFunction entry, relative to backend/src (INFRASTRUCTURE.md §5 entry names). */
  readonly entry: string;
  readonly factory: string;
  readonly factoryName: string;
  /**
   * The other modules the entry wires in: its composition builder, the stream decoder, or both for subscription-sync
   * (S07 D20) and, from S06, stream-handler.
   */
  readonly builder: readonly string[];
}

const API: string = "entrypoints/api";
const MAIL: string = "entrypoints/mail";
const ENGINE: string = "entrypoints/engine";
const MAPPERS: string = `${API}/mappers.ts`;
const OBSERVABILITY: string = "entrypoints/shared/observability";
const COURT_CHECK_PORT: string = "application/ports/CourtCheckQueue";
const USER_NOTIFICATION_PORT: string = "application/ports/UserNotificationQueue";
const LOGGER_PACKAGE: string = "@aws-lambda-powertools/logger";

const ENTRIES: readonly EntryLayout[] = [
  {
    entry: `${ENGINE}/orchestrator.ts`,
    factory: `${ENGINE}/createOrchestratorHandler`,
    factoryName: "createOrchestratorHandler",
    builder: ["composition/queueCourtChecks"],
  },
  {
    entry: `${ENGINE}/worker.ts`,
    factory: `${ENGINE}/createWorkerHandler`,
    factoryName: "createWorkerHandler",
    builder: ["composition/checkCourtAvailability"],
  },
  {
    entry: `${ENGINE}/stream-handler.ts`,
    factory: `${ENGINE}/createStreamHandler`,
    factoryName: "createStreamHandler",
    // One of the two entrypoint → adapter imports the layer rules allow (SOFTWARE_ARCHITECTURE.md §8, R10.6); S06
    // adds the AP-04 use case's builder (R13.2).
    builder: ["composition/findSubscribers", "adapters/dynamodb/streams/decodeSlotChange"],
  },
  {
    entry: `${ENGINE}/subscription-sync.ts`,
    factory: `${ENGINE}/createSubscriptionSyncHandler`,
    factoryName: "createSubscriptionSyncHandler",
    // The other allowed entrypoint → adapter import, as stream-handler.ts imports its decoder (S07 D20, R14.3).
    builder: ["composition/syncSubscriptions", "adapters/dynamodb/streams/decodePreferencesChange"],
  },
  {
    entry: `${ENGINE}/notifier.ts`,
    factory: `${ENGINE}/createNotifierHandler`,
    factoryName: "createNotifierHandler",
    builder: ["composition/notifyUser"],
  },
  {
    entry: `${API}/get-preferences.ts`,
    factory: `${API}/createGetPreferencesHandler`,
    factoryName: "createGetPreferencesHandler",
    builder: ["composition/getPreferences"],
  },
  {
    entry: `${API}/put-preferences.ts`,
    factory: `${API}/createPutPreferencesHandler`,
    factoryName: "createPutPreferencesHandler",
    builder: ["composition/savePreferences"],
  },
  {
    entry: `${API}/list-notifications.ts`,
    factory: `${API}/createListNotificationsHandler`,
    factoryName: "createListNotificationsHandler",
    builder: ["composition/listNotifications"],
  },
  // S10: GET /courts. Its builder also hands over the bookingUrlTemplate builder, so the entry imports no adapter.
  {
    entry: `${API}/list-courts.ts`,
    factory: `${API}/createListCourtsHandler`,
    factoryName: "createListCourtsHandler",
    builder: ["composition/listCourts"],
  },
  // S16: the support-inbox Forwarder, invoked by an SES receipt rule rather than by SQS, a stream or API Gateway.
  {
    entry: `${MAIL}/forward-support-email.ts`,
    factory: `${MAIL}/createForwardSupportEmailHandler`,
    factoryName: "createForwardSupportEmailHandler",
    builder: ["composition/forwardSupportEmail"],
  },
];

/** The entry files and factory files ENTRIES places directly in `folder`, sorted. */
function entryAndFactoryFilesIn(folder: string): string[] {
  return ENTRIES.filter((e: EntryLayout) => path.dirname(e.entry) === folder)
    .flatMap((e: EntryLayout) => [e.entry, `${e.factory}.ts`])
    .sort();
}

const FILES: string[] = srcFiles();

function importsOf(relativePath: string): ModuleImport[] {
  return moduleImports(relativePath, readSrc(relativePath));
}

function isUnder(target: string, folder: string): boolean {
  return target === folder || target.startsWith(`${folder}/`);
}

function isLoggerPackage(target: string): boolean {
  return target === LOGGER_PACKAGE || target.startsWith(`${LOGGER_PACKAGE}/`);
}

describe("source scan helpers recognise what they must", () => {
  const file: string = `${ENGINE}/example.ts`;

  it.each([
    ['import { a } from "./b";', [{ target: `${ENGINE}/b`, line: 1, typeOnly: false, names: [{ name: "a", typeOnly: false }] }]],
    ['import type { A } from "../shared/x.js";', [{ target: "entrypoints/shared/x", line: 1, typeOnly: true, names: [{ name: "A", typeOnly: true }] }]],
    ['import { type A, b as c } from "zod";', [{ target: "zod", line: 1, typeOnly: false, names: [{ name: "A", typeOnly: true }, { name: "b", typeOnly: false }] }]],
    ['import * as z from "zod";', [{ target: "zod", line: 1, typeOnly: false, names: [{ name: "*", typeOnly: false }] }]],
    ['import "../../config/env";', [{ target: "config/env", line: 1, typeOnly: false, names: [] }]],
    ['export { x } from "../../adapters/y";', [{ target: "adapters/y", line: 1, typeOnly: false, names: [{ name: "x", typeOnly: false }] }]],
    ['const l = require("@aws-lambda-powertools/logger");', [{ target: LOGGER_PACKAGE, line: 1, typeOnly: false, names: [] }]],
    ['void import("@aws-lambda-powertools/logger/middleware");', [{ target: `${LOGGER_PACKAGE}/middleware`, line: 1, typeOnly: false, names: [] }]],
    ['// import { a } from "./b";\nconst s = "import x from \'./c\'";', []],
  ] as const)("%s", (text: string, expected: readonly ModuleImport[]) => {
    expect(moduleImports(file, text)).toEqual(expected);
  });

  it("resolves relative specifiers against backend/src", () => {
    expect(resolveTarget(`${ENGINE}/worker.ts`, "../../composition/checkCourtAvailability")).toBe(
      "composition/checkCourtAvailability",
    );
    expect(resolveTarget(`${ENGINE}/worker.ts`, "./createWorkerHandler.js")).toBe(`${ENGINE}/createWorkerHandler`);
  });

  it.each([
    ["const a = process.env.X;", [1]],
    ['const a = process["env"];', [1]],
    ["const a = globalThis.process.env;", [1]],
    ["// process.env.X\nconst s = 'process.env';", []],
  ] as const)("process.env: %s", (text: string, lines: readonly number[]) => {
    expect(processEnvLines(file, text)).toEqual(lines);
  });

  it("finds declarations at any depth", () => {
    const text: string = "export const A = 1;\ntype B = string;\nfunction f() { class C {} interface D {} }";
    expect(declaredNames(file, text).sort()).toEqual(["A", "B", "C", "D", "f"]);
  });

  it("describes an entry's non-import statements", () => {
    const text: string = 'import { f } from "./f";\nexport const handler = f({ a: 1 });\nconst x = 2;\nf();';
    expect(nonImportStatements(file, text)).toEqual([
      "export const handler = f(…)",
      "const x = (not a call)",
      "ExpressionStatement",
    ]);
  });
});

describe("R10.3 each Lambda has a wiring-only entry file and a handler factory (D8)", () => {
  it("entrypoints/engine holds exactly the five entries and their five factories", () => {
    const engineFiles: string[] = FILES.filter((f: string) => path.dirname(f) === ENGINE);
    // Five entries and five factories, so the name stays true if ENTRIES gains or loses an engine row.
    expect(entryAndFactoryFilesIn(ENGINE)).toHaveLength(10);
    expect(engineFiles).toEqual(entryAndFactoryFilesIn(ENGINE));
  });

  // Code shared by the api factories lives in mappers.ts or entrypoints/shared/, so the folder stays this list.
  it("S07 R14.2 entrypoints/api holds exactly the three entries, their three factories and mappers.ts", () => {
    const apiFiles: string[] = FILES.filter((f: string) => path.dirname(f) === API);
    expect(apiFiles).toEqual([...entryAndFactoryFilesIn(API), MAPPERS].sort());
  });

  it("S16 R6.5 entrypoints/mail holds exactly the Forwarder's entry and its factory", () => {
    const mailFiles: string[] = FILES.filter((f: string) => path.dirname(f) === MAIL);
    expect(mailFiles).toEqual(entryAndFactoryFilesIn(MAIL));
    expect(mailFiles).toHaveLength(2);
  });
  describe.each(ENTRIES)("$entry", (layout: EntryLayout) => {
    it("imports only its factory, its builder and the shared logger", () => {
      expect(FILES).toContain(layout.entry);
      const targets: string[] = importsOf(layout.entry).map((i: ModuleImport) => i.target);
      expect([...new Set(targets)].sort()).toEqual([...layout.builder, layout.factory, OBSERVABILITY].sort());
    });

    it("imports the factory function by name and `logger` from observability", () => {
      expect(FILES).toContain(layout.entry);
      const imports: ModuleImport[] = importsOf(layout.entry);
      const valueNames = (target: string): string[] =>
        imports
          .filter((i: ModuleImport) => i.target === target)
          .flatMap((i: ModuleImport) => i.names.filter((n: ImportedName) => !n.typeOnly).map((n: ImportedName) => n.name));
      expect(valueNames(layout.factory)).toContain(layout.factoryName);
      expect(valueNames(OBSERVABILITY)).toEqual(["logger"]);
    });

    it("has no statement other than `export const handler = <factory>(…)`", () => {
      expect(FILES).toContain(layout.entry);
      expect(nonImportStatements(layout.entry, readSrc(layout.entry))).toEqual([
        `export const handler = ${layout.factoryName}(…)`,
      ]);
    });
  });

  // A factory receives its use case or decoder and a LogSink as arguments, so it never builds adapters, reads
  // configuration or creates the Powertools Logger itself. Type imports count too: a factory that names an adapter
  // type is coupled to it.
  describe.each(ENTRIES)("$factory", (layout: EntryLayout) => {
    const factoryFile: string = `${layout.factory}.ts`;

    it("imports nothing from composition/, config/, adapters/ or the entry files", () => {
      expect(FILES).toContain(factoryFile);
      const forbidden: string[] = importsOf(factoryFile)
        .filter(
          (i: ModuleImport) =>
            isUnder(i.target, "composition") ||
            isUnder(i.target, "config") ||
            isUnder(i.target, "adapters") ||
            ENTRIES.some((e: EntryLayout) => i.target === e.entry.replace(/\.ts$/, "")),
        )
        .map((i: ModuleImport) => `${factoryFile}:${i.line} → ${i.target}`);
      expect(forbidden).toEqual([]);
    });

    it("imports no AWS SDK package and not the Powertools Logger", () => {
      expect(FILES).toContain(factoryFile);
      const forbidden: string[] = importsOf(factoryFile)
        .filter((i: ModuleImport) => i.target.startsWith("@aws-sdk/") || isLoggerPackage(i.target))
        .map((i: ModuleImport) => `${factoryFile}:${i.line} → ${i.target}`);
      expect(forbidden).toEqual([]);
    });
  });
});

describe("R10.4 the court-check message contract is defined once, next to its port (D7)", () => {
  it("only application/ports/CourtCheckQueue.ts declares CourtCheckMessage", () => {
    const declaring: string[] = FILES.filter((f: string) => declaredNames(f, readSrc(f)).includes("CourtCheckMessage"));
    expect(declaring).toEqual([`${COURT_CHECK_PORT}.ts`]);
  });

  // Both ends of the queue use the same schema: the adapter encodes with it, the worker decodes with it.
  it.each(["adapters/sqs/SqsCourtCheckQueue.ts", `${ENGINE}/createWorkerHandler.ts`])(
    "%s has a value import of CourtCheckMessage from the port",
    (file: string) => {
      expect(FILES).toContain(file);
      const names: ImportedName[] = importsOf(file)
        .filter((i: ModuleImport) => i.target === COURT_CHECK_PORT)
        .flatMap((i: ModuleImport) => [...i.names]);
      expect(names).toContainEqual({ name: "CourtCheckMessage", typeOnly: false });
    },
  );
});

describe("S06 R13.1 the user-notification message contract is defined once, next to its port", () => {
  it("only application/ports/UserNotificationQueue.ts declares UserNotificationMessage", () => {
    const declaring: string[] = FILES.filter((f: string) =>
      declaredNames(f, readSrc(f)).includes("UserNotificationMessage"),
    );
    expect(declaring).toEqual([`${USER_NOTIFICATION_PORT}.ts`]);
  });

  // Both ends of the queue use the same schema: the adapter encodes with it, the notifier decodes with it.
  it.each(["adapters/sqs/SqsUserNotificationQueue.ts", `${ENGINE}/createNotifierHandler.ts`])(
    "%s has a value import of UserNotificationMessage from the port",
    (file: string) => {
      expect(FILES).toContain(file);
      const names: ImportedName[] = importsOf(file)
        .filter((i: ModuleImport) => i.target === USER_NOTIFICATION_PORT)
        .flatMap((i: ModuleImport) => [...i.names]);
      expect(names).toContainEqual({ name: "UserNotificationMessage", typeOnly: false });
    },
  );
});

describe("R10.5 only entrypoints/shared/observability.ts imports the Powertools Logger", () => {
  it("no other file imports @aws-lambda-powertools/logger or a subpath of it, even for types", () => {
    const importers: string[] = FILES.filter((f: string) =>
      importsOf(f).some((i: ModuleImport) => isLoggerPackage(i.target)),
    );
    expect(importers).toEqual([`${OBSERVABILITY}.ts`]);
  });
});

describe("R10.6 entrypoints reach adapters only through the stream decoder", () => {
  it("the only entrypoints → adapters imports are stream-handler.ts → adapters/dynamodb/streams/decodeSlotChange and subscription-sync.ts → adapters/dynamodb/streams/decodePreferencesChange", () => {
    const edges: string[] = FILES.filter((f: string) => isUnder(f, "entrypoints")).flatMap((f: string) =>
      importsOf(f)
        .filter((i: ModuleImport) => isUnder(i.target, "adapters"))
        .map((i: ModuleImport) => `${f} → ${i.target}`),
    );
    expect(edges.sort()).toEqual([
      `${ENGINE}/stream-handler.ts → adapters/dynamodb/streams/decodeSlotChange`,
      `${ENGINE}/subscription-sync.ts → adapters/dynamodb/streams/decodePreferencesChange`,
    ]);
  });
});

// ESLint enforces this on files as they are edited (lint.test.ts, R10.1); the scan checks the files that exist.
describe("R10.1 only config/ reads process.env", () => {
  it("no file outside config/ references process.env", () => {
    const offenders: string[] = FILES.filter((f: string) => !isUnder(f, "config")).flatMap((f: string) =>
      processEnvLines(f, readSrc(f)).map((line: number) => `${f}:${line}`),
    );
    expect(offenders).toEqual([]);
  });

  it("config/env.ts is the reader", () => {
    expect(processEnvLines("config/env.ts", readSrc("config/env.ts")).length).toBeGreaterThan(0);
  });
});
