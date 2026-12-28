import { AUTHOR_ROLES, type AuthorRole } from "./kit/contract";
import { MEMORY_MODES, type MemoryMode } from "./memory/policy";
import packageJson from "./package.json" with { type: "json" };

function flag(args: string[], name: string): string | undefined {
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? args[index + 1] : undefined;
}

export function parseFuel(args: string[]): number {
  const index = args.indexOf("--fuel");
  if (args.some((arg) => arg.startsWith("--fuel=")) || index !== args.lastIndexOf("--fuel")) {
    throw new Error("use --fuel N once, where N is a positive safe integer");
  }
  if (index === -1) return 8;
  const value = args[index + 1];
  const fuel = Number(value);
  if (!value || !/^\d+$/.test(value) || !Number.isSafeInteger(fuel) || fuel < 1) {
    throw new Error("--fuel must be a positive safe integer");
  }
  return fuel;
}

const RUN_USAGE = 'usage: trellis run "<mission>" [--memory-mode learn|recall|baseline] [--fuel N] [--dry-run]';

class RunUsageError extends Error {}

function parseRun(args: string[]) {
  const fuel = parseFuel(args);
  let mission: string | undefined;
  let memoryMode: MemoryMode | undefined;
  let dryRun = false;
  for (let index = 0; index < args.length; index++) {
    const arg = args[index];
    if (arg === "--fuel") {
      index++; // parseFuel already validated this value and rejected duplicates.
    } else if (arg === "--memory-mode") {
      if (memoryMode !== undefined) throw new Error("use --memory-mode only once");
      const value = args[++index];
      if (!value || value.startsWith("-")) throw new Error("missing value for --memory-mode");
      memoryMode = MEMORY_MODES.find((mode) => mode === value);
      if (!memoryMode) throw new Error(`--memory-mode must be one of ${MEMORY_MODES.join("|")}`);
    } else if (arg === "--dry-run") {
      if (dryRun) throw new Error("use --dry-run only once");
      dryRun = true;
    } else if (arg.startsWith("-")) {
      throw new Error(`unknown option ${arg}`);
    } else if (mission !== undefined) {
      throw new Error(`unexpected argument "${arg}". Quote the entire mission as one argument.`);
    } else {
      mission = arg;
    }
  }
  if (!mission?.trim()) throw new Error("missing mission");
  return { mission, memoryMode: memoryMode ?? "recall", fuel, dryRun };
}

export async function runCommand(args: string[], runMission?: typeof import("./runtime/author").runMission) {
  let options;
  try {
    options = parseRun(args);
  } catch (error) {
    throw new RunUsageError(`${error instanceof Error ? error.message : error}\n${RUN_USAGE}`);
  }
  const run = runMission ?? (await import("./runtime/author")).runMission;
  return run(options);
}

async function main() {
  const argv = process.argv.slice(2);
  const allowInfo = argv[0] !== "run" || argv.length === 2;
  if (allowInfo && (argv.includes("--version") || argv.includes("-v"))) {
    console.log(packageJson.version);
    return;
  }
  if (allowInfo && (argv.includes("--help") || argv.includes("-h"))) {
    console.log(`usage: trellis validate <script.tsx> --role <${AUTHOR_ROLES.join("|")}> [--fuel N]
${RUN_USAGE}
usage: trellis ledger [--mission <mission-id>]
usage: trellis --version
usage: trellis -v
usage: trellis --help
usage: trellis -h

--fuel N accepts a positive safe integer (default 8).`);
    return;
  }
  const [command, ...args] = argv;
  if (command === "validate") {
    const { validateScript } = await import("./validator/index");
    const script = args.find((arg) => !arg.startsWith("--") && args[args.indexOf(arg) - 1] !== "--role" && args[args.indexOf(arg) - 1] !== "--fuel");
    const role = flag(args, "role") as AuthorRole | undefined;
    if (!script || !role || !(AUTHOR_ROLES as readonly string[]).includes(role)) {
      throw new Error(`usage: trellis validate <script.tsx> --role <${AUTHOR_ROLES.join("|")}> [--fuel N]`);
    }
    const result = await validateScript(script, { role, fuelGrant: parseFuel(args) });
    for (const diagnostic of result.diagnostics) console.log(`[${diagnostic.stage}/${diagnostic.code}] ${diagnostic.message}`);
    console.log(result.ok ? "accepted" : `rejected (${result.diagnostics.length} diagnostic(s))`);
    process.exit(result.ok ? 0 : 1);
  }
  if (command === "run") {
    const result = await runCommand(args);
    console.log(JSON.stringify(result, null, 2));
    process.exit(result.ok ? 0 : 1);
  }
  if (command === "ledger") {
    const { readLedger, DEFAULT_LEDGER_PATH } = await import("./runtime/ledger");
    const missionId = flag(args, "mission");
    const rows = readLedger(missionId ? { missionId } : undefined, DEFAULT_LEDGER_PATH);
    for (const row of rows) console.log(JSON.stringify(row));
    if (rows.length === 0) console.log("no ledger rows");
    return;
  }
  throw new Error("usage: trellis <validate|run|ledger|--version> ...");
}

if (import.meta.main) {
  try {
    await main();
  } catch (error) {
    if (!(error instanceof RunUsageError)) throw error;
    console.error(error.message);
    process.exitCode = 1;
  }
}
