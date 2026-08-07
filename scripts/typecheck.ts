/**
 * Typecheck gate for Trellis' own sources.
 *
 * `tsc` also checks `.ts` sources imported from `node_modules`, and the published
 * `@smthrs/testing` package does not typecheck standalone here (it imports the
 * optional native `koffi` dependency and uses `.ts` import specifiers). `exclude`
 * does not suppress that, because it only bounds the root file set, not imports.
 *
 * Shimming the module via tsconfig `paths` is NOT an option: Bun honors `paths`
 * at runtime, so the shim would replace the real implementation and break every
 * test that renders a workflow.
 *
 * So: run tsc, drop diagnostics originating inside node_modules, and fail on
 * anything left. Errors in our own code still fail the gate.
 */
const proc = Bun.spawn(["bunx", "tsc", "--noEmit"], { cwd: new URL("..", import.meta.url).pathname, stdout: "pipe", stderr: "pipe" });
const [stdout, stderr] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text()]);
await proc.exited;

const lines = `${stdout}${stderr}`.split("\n").filter((line) => line.trim().length > 0);
const ours: string[] = [];
let skipping = false;
for (const line of lines) {
  const startsDiagnostic = /^\S.*\(\d+,\d+\): (error|warning) TS\d+:/.test(line);
  if (startsDiagnostic) skipping = line.startsWith("node_modules/");
  if (!skipping) ours.push(line);
}

const vendored = lines.length - ours.length;
if (vendored > 0) console.log(`(ignored ${vendored} diagnostic line(s) from node_modules sources)`);
if (ours.length > 0) {
  console.error(ours.join("\n"));
  console.error(`\ntypecheck failed: ${ours.filter((line) => /: error TS\d+:/.test(line)).length} error(s) in Trellis sources`);
  process.exit(1);
}
console.log("typecheck clean");
