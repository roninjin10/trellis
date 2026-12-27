import { expect, test } from "bun:test";
import { parseFuel } from "./cli";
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
