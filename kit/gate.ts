import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, resolve } from "node:path";
import { LIMITS } from "./contract";

export type GateResult = {
  command: string;
  cwd: string;
  exitCode: number;
  passed: boolean;
  output: string;
  evidencePath?: string;
  captured?: boolean;
};

export async function runGateCommand(props: { id: string; command: string; cwd?: string; evidencePath?: string }): Promise<GateResult> {
  const cwd = props.cwd ?? process.cwd();
  const proc = Bun.spawn(["/bin/sh", "-c", props.command], { cwd, stdout: "pipe", stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited]);
  const output = `${stdout}${stderr}`.slice(0, LIMITS.gateOutputChars);
  const result: GateResult = {
    command: props.command,
    cwd,
    exitCode,
    passed: exitCode === 0,
    output,
    ...(props.evidencePath ? { evidencePath: props.evidencePath, captured: false } : {}),
  };
  if (!props.evidencePath) return result;

  // Gate output used to exist only in the Smithers output row. That made a
  // worker's terminal proof ephemeral and left settlement unable to point a
  // reviewer at the actual bytes. Keep the row for machine inspection, but
  // also write a bounded, durable artifact in the mission evidence directory.
  try {
    const path = isAbsolute(props.evidencePath) ? props.evidencePath : resolve(process.cwd(), props.evidencePath);
    mkdirSync(dirname(path), { recursive: true });
    const terminalCapture = `${output}${output.endsWith("\n") || output.length === 0 ? "" : "\n"}exit=${exitCode}\n`;
    writeFileSync(path, terminalCapture, "utf8");
    result.captured = true;
  } catch (error) {
    // A successful command without a durable capture is not a successful gate:
    // otherwise the evidence contract would claim proof that cannot be found.
    result.passed = false;
    result.output = `${output}${output.endsWith("\n") || output.length === 0 ? "" : "\n"}capture failed: ${error instanceof Error ? error.message : String(error)}`.slice(
      0,
      LIMITS.gateOutputChars,
    );
  }
  return result;
}
