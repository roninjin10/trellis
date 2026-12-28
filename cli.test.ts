import { expect, mock, test } from "bun:test";
import { parseFuel, runCommand } from "./cli";
import packageJson from "./package.json" with { type: "json" };

for (const flag of ["--version", "-v"]) {
  test(`prints the package version with ${flag}`, async () => {
    const process = Bun.spawn(["bun", "cli.ts", flag], {
      cwd: import.meta.dir,
      stdout: "pipe",
      stderr: "pipe",
    });

    expect((await new Response(process.stdout).text()).trim()).toBe(packageJson.version);
    expect(await process.exited).toBe(0);
  }, 30_000);
}

for (const flag of ["--help", "-h"]) {
  test(`prints usage with ${flag}`, async () => {
    const process = Bun.spawn(["bun", "cli.ts", flag], {
      cwd: import.meta.dir,
      stdout: "pipe",
      stderr: "pipe",
    });

    const stdout = await new Response(process.stdout).text();
    expect(await process.exited).toBe(0);
    expect(stdout).toContain("usage: trellis validate");
    expect(stdout).toContain("usage: trellis run");
    expect(stdout).toContain("usage: trellis ledger");
  }, 30_000);
}

test("fuel defaults only when omitted and accepts positive safe integers", () => {
  expect(parseFuel(["--dry-run"])).toBe(8);
  expect(parseFuel(["--fuel", "1"])).toBe(1);
  expect(parseFuel(["--fuel", String(Number.MAX_SAFE_INTEGER)])).toBe(Number.MAX_SAFE_INTEGER);
});

test("rejects missing, malformed, repeated and unsafe fuel values", () => {
  expect(() => parseFuel(["--fuel"])).toThrow("--fuel");
  expect(() => parseFuel(["--fuel=0"])).toThrow("--fuel");
  expect(() => parseFuel(["--fuel", "1", "--fuel", "2"])).toThrow("--fuel");
  for (const value of ["--dry-run", "", "NaN", "Infinity", "1.5", "0", "-1", "9007199254740992"]) {
    expect(() => parseFuel(["--fuel", value])).toThrow("--fuel");
  }
});

test("invalid run arguments never start a mission", async () => {
  const runMission = mock(async () => ({ ok: true as const, missionId: "test", scriptPath: "test.tsx" }));
  for (const args of [
    ["demo", "--dryrun"],
    ["demo", "--dry-run=true"],
    ["demo", "-x"],
    ["demo", "--dry-run", "--dry-run"],
    ["demo", "--memory-mode"],
    ["demo", "--memory-mode", "--dry-run"],
    ["demo", "--memory-mode", "invalid"],
    ["demo", "--memory-mode", "learn", "--memory-mode", "recall"],
    ["demo", "--fuel", "2", "--fuel", "3"],
    ["demo", "--fuel", "1.5"],
    ["demo", "extra"],
    ["--dry-run"],
  ]) {
    await expect(runCommand(args, runMission)).rejects.toThrow("usage: trellis run");
  }
  expect(runMission).not.toHaveBeenCalled();
});

test("run forwards dry-run, memory mode and fuel after parsing one mission", async () => {
  const runMission = mock(async () => ({ ok: true as const, missionId: "test", scriptPath: "test.tsx" }));
  await runCommand(["demo", "--dry-run"], runMission);
  expect(runMission).toHaveBeenCalledWith({ mission: "demo", dryRun: true, memoryMode: "recall", fuel: 8 });
  await runCommand(["--memory-mode", "learn", "learn", "--fuel", "2"], runMission);
  expect(runMission).toHaveBeenCalledWith({ mission: "learn", dryRun: false, memoryMode: "learn", fuel: 2 });
});
