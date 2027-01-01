import { expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LIMITS } from "./contract";
import { runGateCommand } from "./gate";

for (const exitCode of [0, 7]) {
  test(`gate exit ${exitCode} with optional, successful and failed evidence capture`, async () => {
    const cwd = mkdtempSync(join(tmpdir(), "trellis-gate-"));
    try {
      // A regular file also gives a deterministic failure when used as a directory.
      const marker = join(cwd, "marker");
      writeFileSync(marker, "proof  \n");
      const gate = {
        id: "check",
        cwd,
        command: `IFS= read -r line < marker && printf '%s' "$line"; exit ${exitCode}`,
      };
      const plain = await runGateCommand(gate);
      expect(plain).toMatchObject({ exitCode, passed: exitCode === 0, output: "proof  " });
      expect(plain.captured).toBeUndefined();
      expect(plain.evidencePath).toBeUndefined();

      const evidencePath = join(cwd, "nested", "check.txt");
      const saved = await runGateCommand({ ...gate, evidencePath });
      expect(saved).toMatchObject({ exitCode, passed: exitCode === 0, captured: true, evidencePath });
      expect(readFileSync(evidencePath, "utf8")).toBe(`proof  \nexit=${exitCode}\n`);

      const blocked = join(marker, "check.txt");
      const failed = await runGateCommand({ ...gate, evidencePath: blocked });
      expect(failed).toMatchObject({ exitCode, passed: false, captured: false, evidencePath: blocked });
      expect(failed.output).toStartWith("proof  \ncapture failed: ");
      expect(readFileSync(marker, "utf8")).toBe("proof  \n");
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });
}

test("stdout and stderr share a single capture limit and a silent retry replaces stale evidence", async () => {
  const cwd = mkdtempSync(join(tmpdir(), "trellis-gate-"));
  try {
    const evidencePath = join(cwd, "check.txt");
    const gate = { id: "check", cwd, evidencePath };
    const width = LIMITS.gateOutputChars - 2;
    const prefix = "0".repeat(width);
    for (const suffix of ["!", "!?", "!?X"]) {
      const command = `printf '%0${width}d' 0; printf '%s' '${suffix}' >&2; exit 9`;
      const result = await runGateCommand({ ...gate, command });
      const expected = prefix + suffix.slice(0, 2);
      expect(result.output).toBe(expected);
      expect(readFileSync(evidencePath, "utf8")).toBe(`${expected}\nexit=9\n`);
    }

    const retry = await runGateCommand({ ...gate, command: "exit 0" });
    expect(retry).toMatchObject({ passed: true, captured: true, output: "" });
    expect(readFileSync(evidencePath, "utf8")).toBe("exit=0\n");
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});
