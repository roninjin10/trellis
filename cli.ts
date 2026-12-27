import { readLedger, DEFAULT_LEDGER_PATH } from "./runtime/ledger";
import { runMission } from "./runtime/author";
import { MEMORY_MODES, type MemoryMode } from "./memory/policy";
import { AUTHOR_ROLES, type AuthorRole } from "./kit/seats";
import { validateScript } from "./validator/index";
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

async function main() {
  const argv = process.argv.slice(2);
  if (argv.includes("--version") || argv.includes("-v")) {
    console.log(packageJson.version);
    return;
  }
  if (argv.includes("--help") || argv.includes("-h")) {
    console.log(`usage: trellis validate <script.tsx> --role <${AUTHOR_ROLES.join("|")}> [--fuel N]
usage: trellis run "<mission>" [--memory-mode learn|recall|baseline] [--fuel N] [--dry-run]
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
    const mission = args.find((arg) => !arg.startsWith("--") && !["--memory-mode", "--fuel"].includes(args[args.indexOf(arg) - 1] ?? ""));
    if (!mission) throw new Error('usage: trellis run "<mission>" [--memory-mode learn|recall|baseline] [--fuel N] [--dry-run]');
    const mode = flag(args, "memory-mode") ?? "recall";
    if (!(MEMORY_MODES as readonly string[]).includes(mode)) throw new Error(`--memory-mode must be one of ${MEMORY_MODES.join("|")}`);
    const result = await runMission({
      mission,
      memoryMode: mode as MemoryMode,
      fuel: parseFuel(args),
      dryRun: args.includes("--dry-run"),
    });
    console.log(JSON.stringify(result, null, 2));
    process.exit(result.ok ? 0 : 1);
  }
  if (command === "ledger") {
    const missionId = flag(args, "mission");
    const rows = readLedger(missionId ? { missionId } : undefined, DEFAULT_LEDGER_PATH);
    for (const row of rows) console.log(JSON.stringify(row));
    if (rows.length === 0) console.log("no ledger rows");
    return;
  }
  throw new Error("usage: trellis <validate|run|ledger|--version> ...");
}

if (import.meta.main) await main();
