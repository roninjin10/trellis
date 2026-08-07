import { expect, test } from "bun:test";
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
