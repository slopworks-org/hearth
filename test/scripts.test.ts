import { afterAll, describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import ts from "typescript";
import { DEFAULT_NEW_SCRIPT_TEMPLATE } from "../src/fieldUtils";
import { buildCollectionDts, SCRIPT_TYPES_DTS } from "../src/scriptTypesDts";
import type { Collection } from "../src/types";

const tempDataDir = fs.mkdtempSync(
  path.join(os.tmpdir(), "hearth-scripts-test-"),
);
process.env.DATABASE_PATH = ":memory:";
process.env.DATA_DIR = tempDataDir;

const {
  createCollectionItemRecord,
  createCollectionRecord,
  db,
  initDatabase,
  listCollections,
  updateCollectionRecord,
} = await import("../server/db");
const { testScriptCode } = await import("../server/scriptRunner");

initDatabase();

function resetCollections(): void {
  // Isolate from other test files sharing the in-memory DB module in `bun test`.
  db.exec(`
    DELETE FROM collection_views;
    DELETE FROM collection_scripts;
    DELETE FROM collection_items;
    DELETE FROM collections;
  `);
}

afterAll(() => {
  resetCollections();
  fs.rmSync(tempDataDir, { recursive: true, force: true });
});

const TS_LIB_DIR = path.dirname(
  ts.getDefaultLibFilePath({ target: ts.ScriptTarget.ES2022 }),
);

function checkScriptWithTypeScript(
  code: string,
  dts: string,
): readonly ts.Diagnostic[] {
  const compilerOptions: ts.CompilerOptions = {
    target: ts.ScriptTarget.ESNext,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    strict: true,
    noEmit: true,
    lib: ["lib.es2022.d.ts"],
  };

  const scriptFile = "script.ts";
  const dtsFile = "hearth-script.d.ts";

  const host = ts.createCompilerHost(compilerOptions);
  const originalGetSourceFile = host.getSourceFile.bind(host);
  const originalFileExists = host.fileExists.bind(host);

  host.fileExists = (fileName) => {
    if (fileName === scriptFile || fileName === dtsFile) return true;
    return originalFileExists(fileName);
  };

  host.getSourceFile = (fileName, languageVersion) => {
    if (fileName === scriptFile) {
      return ts.createSourceFile(fileName, code, languageVersion);
    }
    if (fileName === dtsFile) {
      return ts.createSourceFile(fileName, dts, languageVersion);
    }
    const libCandidate = path.join(TS_LIB_DIR, path.basename(fileName));
    if (fs.existsSync(libCandidate)) {
      return originalGetSourceFile(libCandidate, languageVersion);
    }
    return originalGetSourceFile(fileName, languageVersion);
  };

  const program = ts.createProgram(
    [dtsFile, scriptFile],
    compilerOptions,
    host,
  );
  return ts.getPreEmitDiagnostics(program, program.getSourceFile(scriptFile));
}

function formatDiagnostics(diags: readonly ts.Diagnostic[]): string {
  return diags
    .map((d) => ts.flattenDiagnosticMessageText(d.messageText, "\n"))
    .join("; ");
}

function getPantryCollection(): Collection {
  const pantry = listCollections().find((c) => c.slug === "pantry");
  expect(pantry).toBeDefined();
  return pantry!;
}

describe("Monaco Script TypeScript API", () => {
  test("fresh database boots with 0 pre-seeded collections and supports sanitized collection icons", () => {
    resetCollections();
    initDatabase();
    expect(listCollections()).toEqual([]);

    const created = createCollectionRecord({
      name: "Продукты",
      slug: "pantry",
      icon: "  IconFridge\n",
      fields: [
        {
          key: "quantity",
          label: "Количество",
          type: "number",
          showInList: true,
          units: ["шт", "л"],
          defaultUnit: "шт",
          stepper: true,
        },
        {
          key: "expires_at",
          label: "Годен до",
          type: "date",
          showInList: true,
        },
        {
          key: "category",
          label: "Категория",
          type: "select",
          showInList: true,
          options: ["Молочное", "Другое"],
        },
      ],
    });
    expect(created.icon).toBe("IconFridge");

    createCollectionItemRecord({
      collection: created,
      name: "Молоко",
      values: {
        quantity: { value: 1, unit: "л" },
        category: "Молочное",
      },
      updatedBy: "Тест",
    });

    const longIcon = "Icon".repeat(25);
    const updated = updateCollectionRecord(created.id, { icon: longIcon });
    expect(updated?.icon.length).toBe(64);
  });

  test("SCRIPT_TYPES_DTS and buildCollectionDts contain zero occurrences of unknown", () => {
    expect(SCRIPT_TYPES_DTS).not.toContain("unknown");

    const collections = listCollections();
    expect(collections.length).toBeGreaterThan(0);

    for (const col of collections) {
      const dts = buildCollectionDts(col, collections);
      expect(dts).not.toContain("unknown");
      expect(dts).not.toContain("Record<string, unknown>");
      expect(dts).toContain("type FieldValue =");
      expect(dts).toContain("type CollectionSlug =");
      expect(dts).toContain(
        "daysUntil(dateStr: string | null | undefined): number | null;",
      );
    }
  });

  test("empty collections emit empty interface without index signature", () => {
    const collections = listCollections();
    const emptyCol: Collection = {
      id: 999,
      slug: "empty_test",
      name: "Empty",
      icon: "",
      sort_order: 99,
      fields: [],
      created_at: new Date().toISOString(),
    };
    const dts = buildCollectionDts(emptyCol, [...collections, emptyCol]);
    expect(dts).toContain("interface CollectionValues_empty_test {}");
    expect(dts).not.toContain("unknown");
  });

  test("custom typed scripts and DEFAULT_NEW_SCRIPT_TEMPLATE compile with 0 strict TS diagnostics", () => {
    const collections = listCollections();
    const pantry = collections.find((c) => c.slug === "pantry");
    expect(pantry).toBeDefined();
    if (!pantry) return;

    const dts = buildCollectionDts(pantry, collections);
    const templateDiags = checkScriptWithTypeScript(
      DEFAULT_NEW_SCRIPT_TEMPLATE,
      dts,
    );
    expect(formatDiagnostics(templateDiags)).toBe("");
    expect(templateDiags.length).toBe(0);

    const expiryCode = `
export default function evaluate(ctx: ScriptContext): ScriptResult {
  const rowBadges: Record<number, ScriptBadge> = {};
  let alertCount = 0;

  for (const item of ctx.items) {
    const days = ctx.daysUntil(item.values.expires_at);
    if (days !== null && days <= 3) {
      rowBadges[item.id] = { label: 'Скоро', tone: 'warn' };
      alertCount += 1;
    }
  }

  return {
    sidebarBadge: alertCount > 0 ? { count: alertCount, tone: 'warn' } : null,
    rowBadges,
  };
}
`;
    const expiryDiags = checkScriptWithTypeScript(expiryCode, dts);
    expect(formatDiagnostics(expiryDiags)).toBe("");
    expect(expiryDiags.length).toBe(0);
  });

  test("rejects unknown collection slugs and invalid field keys at compile time", () => {
    const collections = listCollections();
    const pantry = collections.find((c) => c.slug === "pantry");
    expect(pantry).toBeDefined();
    if (!pantry) return;

    const dts = buildCollectionDts(pantry, collections);

    const badSlugCode = `
export default function evaluate(ctx: ScriptContext): ScriptResult {
  ctx.getItems('nonexistent');
  return {};
}
`;
    const badSlugDiags = checkScriptWithTypeScript(badSlugCode, dts);
    expect(badSlugDiags.length).toBeGreaterThan(0);

    const badFieldCode = `
export default function evaluate(ctx: ScriptContext): ScriptResult {
  return {
    rowActions: {
      1: {
        label: 'Test',
        ops: [ctx.ops.updateItem('pantry', 1, { bad_key: 1 })],
      },
    },
  };
}
`;
    const badFieldDiags = checkScriptWithTypeScript(badFieldCode, dts);
    expect(badFieldDiags.length).toBeGreaterThan(0);
  });
});

describe("Script VM Sandbox", () => {
  test("executes TypeScript export default function evaluate cleanly", () => {
    const pantry = getPantryCollection();
    const code = `
export default function evaluate(ctx: ScriptContext): ScriptResult {
  return {
    sidebarBadge: { count: ctx.items.length, tone: 'neutral' },
    alerts: [{ message: 'OK', tone: 'neutral' }],
  };
}
`;
    const res = testScriptCode(pantry, code);
    expect(res.ok).toBe(true);
    expect(res.result?.alerts[0]?.message).toBe("OK");
  });

  test("isolates process, Bun, and fetch globals inside the sandbox", () => {
    const pantry = getPantryCollection();
    const code = `
export default function evaluate(): ScriptResult {
  const g = globalThis as Record<string, string>;
  return {
    alerts: [
      {
        message: [typeof process, typeof Bun, typeof fetch, typeof g['require']].join(','),
        tone: 'neutral',
      },
    ],
  };
}
`;
    const res = testScriptCode(pantry, code);
    expect(res.ok).toBe(true);
    expect(res.result?.alerts[0]?.message).toBe(
      "undefined,undefined,undefined,undefined",
    );
  });

  test("enforces execution timeout on infinite loops", () => {
    const pantry = getPantryCollection();
    const code = `
export default function evaluate(): ScriptResult {
  while (true) {}
}
`;
    const res = testScriptCode(pantry, code);
    expect(res.ok).toBe(false);
    expect(res.error).toBeDefined();
  });

  test("captures syntax errors cleanly", () => {
    const pantry = getPantryCollection();
    const code = `export default function evaluate( {`;
    const res = testScriptCode(pantry, code);
    expect(res.ok).toBe(false);
    expect(res.error).toBeDefined();
  });

  test("rejects bare-body scripts without module export or defineScript", () => {
    const pantry = getPantryCollection();
    const code = `return { alerts: [{ message: 'legacy', tone: 'neutral' }] };`;
    const res = testScriptCode(pantry, code);
    expect(res.ok).toBe(false);
    expect(res.error).toBeDefined();
  });
});
