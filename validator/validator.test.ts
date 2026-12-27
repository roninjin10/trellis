import { describe, expect, test } from "bun:test";
import { rmSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { lintGraph, type ExtractedGraph } from "./graphLint";
import { lintSource } from "./sourceLint";
import { defaultTypecheck, validateScript } from "./index";

const fixtures = join(import.meta.dir, "fixtures");
const noTypecheck = async () => [];

const validSource = `/** @jsxImportSource smthrs */
import { Delegate, Ladder, Sequence } from "trellis/kit";
export default Ladder.script("opus", () => (<Sequence><Delegate id="x" goal="g" acceptance={["done"]} /></Sequence>));
`;

test("typechecks a root script outside tsconfig includes by relative and absolute path", async () => {
  const script = join(import.meta.dir, "..", `authored-${crypto.randomUUID()}.tsx`);
  const paths = [relative(process.cwd(), script), script];
  const source = `import type { ReactNode } from "react";\n${validSource}`;
  try {
    writeFileSync(script, source.replace('goal="g"', 'goal={42}'));
    for (const path of paths) {
      const errors = await defaultTypecheck(path);
      expect(errors).toContainEqual({ stage: "typecheck", code: "ts_error", message: expect.stringContaining("TS2322") });
    }
    writeFileSync(script, source);
    for (const path of paths) expect(await defaultTypecheck(path)).toEqual([]);
  } finally {
    rmSync(script, { force: true });
  }
}, 60_000);

describe("source lint", () => {
  test("accepts a kit-only script", () => expect(lintSource(validSource, "opus")).toEqual([]));
  test("allows type-only imports from anywhere", () => {
    const source = `import type { Foo } from "../somewhere";\n${validSource}`;
    expect(lintSource(source, "opus")).toEqual([]);
  });
  test("rejects non-kit value imports", () => {
    const source = `import { readFileSync } from "node:fs";\n${validSource}`;
    expect(lintSource(source, "opus").map((d) => d.code)).toEqual(["non_kit_import"]);
  });
  test("rejects module-scope side effects", () => {
    const source = `console.log("hi");\n${validSource}`;
    expect(lintSource(source, "opus").map((d) => d.code)).toEqual(["module_side_effect"]);
  });
  test("rejects the wrong author role", () => {
    expect(lintSource(validSource, "fable").map((d) => d.code)).toEqual(["wrong_level_role"]);
  });
  test("rejects a missing or malformed default export", () => {
    expect(lintSource(`import { Ladder } from "trellis/kit";\n`, "opus").map((d) => d.code)).toEqual(["missing_default_export"]);
    expect(lintSource(`import { Ladder } from "trellis/kit";\nexport default 42;\n`, "opus").map((d) => d.code)).toEqual(["invalid_script_shape"]);
  });
});

const delegateMeta = (over: Record<string, unknown> = {}) => ({
  kind: "delegate-author" as const,
  id: "d",
  seat: "sol",
  taskClass: "general",
  goalLength: 10,
  acceptance: [{ id: "done", criterion: "done" }],
  budget: {},
  ...over,
});
const graphWith = (meta: Record<string, unknown> | null, role: ExtractedGraph["role"] = "opus"): ExtractedGraph => ({
  role,
  tasks: [{ nodeId: "d", kind: "agent", hasAgent: true, meta: meta as never, promptLength: 100 }],
});

describe("graph lint", () => {
  test("accepts a structurally sound graph", () => {
    expect(lintGraph(graphWith(delegateMeta()), { role: "opus", fuelGrant: 4 })).toEqual([]);
  });
  test("rejects non-kit tasks", () => {
    expect(lintGraph(graphWith(null), { role: "opus", fuelGrant: 4 }).map((d) => d.code)).toEqual(["non_kit_task"]);
  });
  test("rejects wrong-level seats (ladder direction)", () => {
    const diagnostics = lintGraph(graphWith(delegateMeta({ seat: "terra" })), { role: "opus", fuelGrant: 4 });
    expect(diagnostics.map((d) => d.code)).toEqual(["ladder_direction"]);
  });
  test("routes visual classes to kimi only at fable/opus", () => {
    const kimi = lintGraph(graphWith(delegateMeta({ seat: "kimi", taskClass: "ui" }), "fable"), { role: "fable", fuelGrant: 4 });
    expect(kimi).toEqual([]);
    const sol = lintGraph(graphWith(delegateMeta({ seat: "kimi", taskClass: "ui" }), "sol"), { role: "sol", fuelGrant: 4 });
    expect(sol.map((d) => d.code)).toEqual(["invalid_lane_route"]);
  });
  test("rejects fuel beyond the parent grant", () => {
    const graph: ExtractedGraph = {
      role: "fable",
      tasks: [5, 5].map((fuel, i) => ({
        nodeId: `d${i}`,
        kind: "agent",
        hasAgent: true,
        meta: delegateMeta({ id: `d${i}`, seat: "opus", budget: { fuel } }) as never,
        promptLength: 100,
      })),
    };
    const diagnostics = lintGraph(graph, { role: "fable", fuelGrant: 8 });
    expect(diagnostics.map((d) => d.code)).toEqual(["fuel_overrun"]);
  });
  test("rejects oversized goals and prompts", () => {
    const big = lintGraph(graphWith(delegateMeta({ goalLength: 9_000 })), { role: "opus", fuelGrant: 4 });
    expect(big.map((d) => d.code)).toEqual(["oversized_prompt"]);
    const loud = lintGraph(
      { role: "opus", tasks: [{ nodeId: "d", kind: "agent", hasAgent: true, meta: delegateMeta() as never, promptLength: 20_000 }] },
      { role: "opus", fuelGrant: 4 },
    );
    expect(loud.map((d) => d.code)).toEqual(["oversized_prompt"]);
  });
});

// Each pipeline case spawns a real `bun validator/extract.ts` subprocess, and a
// cold start pays the full smthrs module-graph parse (~9s measured on a loaded
// machine). Bun's 5s default timeout killed every case mid-render and reported
// it as `static_render_failed`, which reads like a validator bug rather than a
// harness limit.
const RENDER_TIMEOUT_MS = 60_000;

describe("validation pipeline (sandboxed static render)", () => {
  const validate = (name: string, role: "fable" | "opus" | "sol" | "kimi", fuelGrant = 8) =>
    validateScript(join(fixtures, name), { role, fuelGrant, typecheck: noTypecheck });

  test("accepts a fable script with kimi routing, research, and a gate", async () => {
    const result = await validate("accept-fable.tsx", "fable");
    expect(result.diagnostics).toEqual([]);
    expect(result.ok).toBeTrue();
    const seats = result.graph!.tasks.map((t) => t.meta).filter((m) => m && "seat" in m).map((m) => (m as { seat: string }).seat);
    expect(seats).toContain("kimi");
    expect(seats).toContain("opus");
    expect(seats).toContain("luna");
  }, RENDER_TIMEOUT_MS);

  test("accepts a sol leaf script delegating to terra", async () => {
    const result = await validate("accept-sol.tsx", "sol");
    expect(result.diagnostics).toEqual([]);
    expect(result.ok).toBeTrue();
  }, RENDER_TIMEOUT_MS);

  test("rejects non-kit imports", async () => {
    const result = await validate("reject-non-kit-import.tsx", "opus");
    expect(result.ok).toBeFalse();
    expect(result.diagnostics.map((d) => d.code)).toContain("non_kit_import");
  }, RENDER_TIMEOUT_MS);

  test("rejects module-scope side effects", async () => {
    const result = await validate("reject-side-effect.tsx", "opus");
    expect(result.ok).toBeFalse();
    expect(result.diagnostics.map((d) => d.code)).toContain("module_side_effect");
  }, RENDER_TIMEOUT_MS);

  test("rejects the wrong Ladder.script role for the level", async () => {
    const result = await validate("reject-wrong-role.tsx", "opus");
    expect(result.ok).toBeFalse();
    expect(result.diagnostics.map((d) => d.code)).toContain("wrong_level_role");
  }, RENDER_TIMEOUT_MS);

  test("rejects oversized goals", async () => {
    const result = await validate("reject-oversized-goal.tsx", "opus");
    expect(result.ok).toBeFalse();
    expect(result.diagnostics.map((d) => d.code)).toContain("oversized_prompt");
  }, RENDER_TIMEOUT_MS);

  test("rejects fuel overruns against the parent grant", async () => {
    const result = await validate("reject-fuel-overrun.tsx", "fable", 8);
    expect(result.ok).toBeFalse();
    expect(result.diagnostics.map((d) => d.code)).toContain("fuel_overrun");
  }, RENDER_TIMEOUT_MS);

  test("rejects visual taskClass authored at sol level", async () => {
    const result = await validate("reject-visual-at-sol.tsx", "sol");
    expect(result.ok).toBeFalse();
    expect(result.diagnostics.some((d) => d.stage === "render" && /no lane/.test(d.message))).toBeTrue();
  }, RENDER_TIMEOUT_MS);
});
