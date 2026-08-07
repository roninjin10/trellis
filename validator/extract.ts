import { pathToFileURL } from "node:url";
import { renderWorkflow } from "smthrs/testing";
import { TRELLIS_META } from "../kit/contract";

async function main() {
  const [scriptPath, inputJson] = process.argv.slice(2);
  if (!scriptPath) throw new Error("usage: bun validator/extract.ts <script.tsx> [inputJson]");
  const input = inputJson ? JSON.parse(inputJson) : { missionId: "validation", goal: "static validation", memoryMode: "baseline", fuel: 8 };
  try {
    const mod = await import(pathToFileURL(scriptPath).href);
    const workflow = mod.default;
    if (!workflow) throw new Error("script has no default export");
    const frame = await renderWorkflow(workflow, { input });
    const tasks = frame.tasks.map((task) => ({
      nodeId: task.nodeId,
      kind: task.kind ?? null,
      hasAgent: Boolean(task.agent),
      meta: (task.meta?.[TRELLIS_META] as unknown) ?? null,
      promptLength: task.prompt?.length ?? 0,
    }));
    process.stdout.write(`__TRELLIS_EXTRACT__${JSON.stringify({ ok: true, role: workflow.trellisRole ?? null, tasks })}__END__\n`);
  } catch (error) {
    process.stdout.write(`__TRELLIS_EXTRACT__${JSON.stringify({ ok: false, error: error instanceof Error ? error.message : String(error) })}__END__\n`);
  }
}

await main();
