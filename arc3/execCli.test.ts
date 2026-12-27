import { expect, test } from "bun:test";
import { execCli } from "./execCli";

test("a missing CLI rejects the request without an unhandled child error", async () => {
  await expect(execCli("/missing/trellis-cli", ["up"])).rejects.toThrow();
  expect(await execCli(process.execPath, ["--version"])).toContain(Bun.version);
});
