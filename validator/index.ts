import { readFileSync } from "node:fs";
import { join } from "node:path";
import { AUTHOR_ROLES, type AuthorRole } from "../kit/seats";
import { lintGraph, type ExtractedGraph, type GraphDiagnostic } from "./graphLint";
import { lintSource, type SourceDiagnostic } from "./sourceLint";

export type Diagnostic = { stage: "typecheck" | "render" | "lint"; code: string; message: string };
export type ValidationResult = { ok: boolean; diagnostics: Diagnostic[]; graph?: ExtractedGraph };

export type ValidateOptions = {
  role: AuthorRole;
  fuelGrant?: number;
  typecheck?: (scriptPath: string) => Promise<Diagnostic[]>;
  extract?: (scriptPath: string, fuelGrant: number) => Promise<{ ok: boolean; graph?: ExtractedGraph; error?: string }>;
};

const REPO_ROOT = join(import.meta.dir, "..");

export async function defaultTypecheck(scriptPath: string): Promise<Diagnostic[]> {
  const proc = Bun.spawn(["bunx", "tsc", "--noEmit"], { cwd: REPO_ROOT, stdout: "pipe", stderr: "pipe" });
  const [stdout, stderr] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text()]);
  await proc.exited;
  return `${stdout}${stderr}`
    .split("\n")
    .filter((line) => line.includes(scriptPath))
    .map((line) => ({ stage: "typecheck" as const, code: "ts_error", message: line.trim().slice(0, 500) }));
}

export async function defaultExtract(scriptPath: string, fuelGrant: number) {
  const input = JSON.stringify({ missionId: "validation", goal: "static validation", memoryMode: "baseline", fuel: Math.max(1, fuelGrant) });
  const proc = Bun.spawn(["bun", join(REPO_ROOT, "validator", "extract.ts"), scriptPath, input], { cwd: REPO_ROOT, stdout: "pipe", stderr: "pipe" });
  const [stdout, stderr] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text()]);
  await proc.exited;
  try {
    const payload = stdout.match(/__TRELLIS_EXTRACT__([\s\S]*?)__END__/)?.[1];
    if (!payload) throw new Error("no payload");
    const parsed = JSON.parse(payload);
    if (parsed.ok) return { ok: true as const, graph: { role: parsed.role, tasks: parsed.tasks } as ExtractedGraph };
    return { ok: false as const, error: String(parsed.error ?? "render failed") };
  } catch {
    return { ok: false as const, error: `graph extraction crashed: ${(stderr || stdout).slice(0, 500)}` };
  }
}

/** The full validation pipeline: typecheck -> sandboxed static render -> structural lint. */
export async function validateScript(scriptPath: string, opts: ValidateOptions): Promise<ValidationResult> {
  if (!(AUTHOR_ROLES as readonly string[]).includes(opts.role)) throw new TypeError(`unknown author role "${opts.role}"`);
  const fuelGrant = opts.fuelGrant ?? 8;
  const diagnostics: Diagnostic[] = [];

  const typecheck = opts.typecheck ?? defaultTypecheck;
  diagnostics.push(...(await typecheck(scriptPath)));

  const source = readFileSync(scriptPath, "utf8");
  diagnostics.push(...(lintSource(source, opts.role) as Diagnostic[]));

  const extract = opts.extract ?? defaultExtract;
  const extracted = await extract(scriptPath, fuelGrant);
  if (!extracted.ok || !extracted.graph) {
    diagnostics.push({ stage: "render", code: "static_render_failed", message: (extracted.error ?? "no graph").slice(0, 1_000) });
  } else {
    diagnostics.push(...(lintGraph(extracted.graph, { role: opts.role, fuelGrant }) as Diagnostic[]));
  }

  const graph = extracted.ok ? extracted.graph : undefined;
  return { ok: diagnostics.length === 0, diagnostics, ...(graph ? { graph } : {}) };
}
