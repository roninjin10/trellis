import { describe, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { normalizeCommand, bindClaimToAcceptance } from "./settle";
import { parseAuthorReturn } from "./author";
import { extractClaim, fetchChildClaim } from "./childrun";

const tmp = mkdtempSync(join(tmpdir(), "trellis-settle-"));
const artifact = join(tmp, "diff.patch");
writeFileSync(artifact, "diff --git a/x b/x\n");

const claim = (over: Record<string, unknown> = {}) => ({
  status: "complete",
  summary: "done",
  acceptance: [
    { criterionId: "parses", status: "passed", evidenceIds: ["e1"], explanation: "ok" },
    { criterionId: "tested", status: "passed", evidenceIds: ["e2"], explanation: "ok" },
  ],
  evidence: [
    { id: "e1", kind: "file", locator: artifact, summary: "the diff" },
    { id: "e2", kind: "output", locator: "out:tests", summary: "test run" },
  ],
  ...over,
});

describe("settlement binding", () => {
  test("binds a fully evidenced claim to the exact acceptance IDs", () => {
    // `out:tests` is a self-citation, so the node must have finished in the run.
    const result = bindClaimToAcceptance(["parses", "tested"], claim(), { corroboratedNodeIds: new Set(["tests"]) });
    expect(result.status).toBe("settled");
    expect(result.score).toBe(1);
  });

  test("scores partial acceptance", () => {
    const result = bindClaimToAcceptance(["parses", "tested"], claim({
      acceptance: [
        { criterionId: "parses", status: "passed", evidenceIds: ["e1"], explanation: "" },
        { criterionId: "tested", status: "failed", evidenceIds: ["e2"], explanation: "" },
      ],
    }), { corroboratedNodeIds: new Set(["tests"]) });
    expect(result.status).toBe("settled");
    expect(result.score).toBe(0.5);
  });

  test("rejects a claim missing an acceptance criterion", () => {
    const result = bindClaimToAcceptance(["parses", "tested"], claim({ acceptance: [{ criterionId: "parses", status: "passed", evidenceIds: ["e1"], explanation: "" }] }));
    expect(result).toMatchObject({ status: "runtime_failed", exitReason: "invalid_return" });
    expect(result.mismatches.join(" ")).toContain('"tested" was never claimed');
  });

  test("rejects unknown criteria", () => {
    const result = bindClaimToAcceptance(["parses"], claim({
      acceptance: [
        { criterionId: "parses", status: "passed", evidenceIds: ["e1"], explanation: "" },
        { criterionId: "invented", status: "passed", evidenceIds: ["e1"], explanation: "" },
      ],
    }));
    expect(result.status).toBe("runtime_failed");
    expect(result.mismatches.join(" ")).toContain('unknown criterion "invented"');
  });

  test("rejects verdicts with no evidence citation", () => {
    const result = bindClaimToAcceptance(["parses"], claim({ acceptance: [{ criterionId: "parses", status: "passed", evidenceIds: [], explanation: "" }] }));
    expect(result.status).toBe("runtime_failed");
    expect(result.mismatches.join(" ")).toContain("no evidence");
  });

  test("rejects citations of missing or unreal evidence artifacts", () => {
    const missingId = bindClaimToAcceptance(["parses"], claim({ acceptance: [{ criterionId: "parses", status: "passed", evidenceIds: ["nope"], explanation: "" }] }));
    expect(missingId.status).toBe("runtime_failed");
    expect(missingId.mismatches.join(" ")).toContain('missing evidence "nope"');
    const unreal = bindClaimToAcceptance(["parses"], claim({
      acceptance: [{ criterionId: "parses", status: "passed", evidenceIds: ["e1"], explanation: "" }],
      evidence: [{ id: "e1", kind: "file", locator: join(tmp, "does-not-exist.ts"), summary: "" }],
    }));
    expect(unreal.status).toBe("runtime_failed");
    expect(unreal.mismatches.join(" ")).toContain("unverifiable file evidence");
  });

  test("rejects malformed claims", () => {
    expect(bindClaimToAcceptance(["parses"], { status: "maybe" })).toMatchObject({ status: "runtime_failed", exitReason: "invalid_return" });
    expect(bindClaimToAcceptance(["parses"], "not a claim").status).toBe("runtime_failed");
  });
});

describe("parseAuthorReturn", () => {
  const script = 'export default Ladder.script("fable", () => null);';

  test("reads the answer out of an AI-SDK result object", () => {
    // Regression: generate() resolves to {content, text, usage, ...}; parsing the
    // wrapper against the schema reported "no parseable script" for a correct answer.
    const result = { content: [{ type: "text", text: "" }], text: JSON.stringify({ script, summary: "ok" }), usage: {} };
    expect(parseAuthorReturn(result)?.script).toBe(script);
  });

  test("accepts a fenced json block and ignores surrounding prose", () => {
    const raw = "Here is the plan:\n\n```json\n" + JSON.stringify({ script, summary: "ok" }) + "\n```\n\nDone.";
    expect(parseAuthorReturn(raw)?.script).toBe(script);
  });

  test("accepts a bare json object and rejects a non-answer", () => {
    expect(parseAuthorReturn(JSON.stringify({ script, summary: "ok" }))?.summary).toBe("ok");
    expect(parseAuthorReturn({ text: "I cannot do that." })).toBeNull();
    expect(parseAuthorReturn(null)).toBeNull();
  });
});

describe("child claim extraction", () => {
  const dbShapedRow = {
    status: "complete",
    summary: "done",
    // Smithers stores nested arrays as JSON strings in output rows.
    acceptance: JSON.stringify([
      { criterionId: "prints-version", status: "passed", evidenceIds: ["out"], explanation: "printed 0.1.0" },
    ]),
    evidence: JSON.stringify([{ id: "out", locator: "package.json", kind: "file" }]),
  };

  test("rehydrates JSON-string columns from a DB-shaped output row", () => {
    // Regression: a verbatim parse rejected every real claim, so every level
    // scored 0 with "child run produced no terminal claim" on a green mission.
    const claim = extractClaim(dbShapedRow);
    expect(claim?.status).toBe("complete");
    expect(claim?.acceptance.map((entry) => entry.criterionId)).toEqual(["prints-version"]);
  });

  test("reads the claim from node output rows, skipping gate and settle nodes", async () => {
    // Regression: the claim was searched for in the `inspect` payload, which
    // carries node metadata only and can never contain an output row.
    const asked: string[] = [];
    const exec = async (args: string[]) => {
      asked.push(args[2] ?? "");
      return args[2] === "impl"
        ? { code: 0, stdout: JSON.stringify(dbShapedRow), stderr: "" }
        : { code: 0, stdout: "{}", stderr: "" };
    };
    const inspectPayload = {
      nodes: [
        { nodeId: "gate-tests", state: "finished" },
        { nodeId: "impl", state: "finished" },
        { nodeId: "impl__settle", state: "finished" },
        { nodeId: "pending-node", state: "pending" },
      ],
    };
    const claim = await fetchChildClaim("run-x", inspectPayload, exec);
    expect(claim?.status).toBe("complete");
    expect(asked).not.toContain("gate-tests");
    expect(asked).not.toContain("impl__settle");
    expect(asked).not.toContain("pending-node");
  });
});

describe("command evidence corroboration", () => {
  const commandClaim = {
    status: "complete" as const,
    summary: "",
    acceptance: [{ criterionId: "prints", status: "passed" as const, evidenceIds: ["cmd"], explanation: "" }],
    evidence: [{ id: "cmd", kind: "command" as const, locator: "terminal: bun cli.ts --version", summary: "" }],
  };

  test("accepts command evidence only when a gate actually ran and passed it", () => {
    // A worker must not be able to make a claim true by naming a command; a
    // deterministic gate in its own run has to have executed and passed it.
    const corroborated = bindClaimToAcceptance(["prints"], commandClaim, {
      corroboratedCommands: new Set(["bun cli.ts --version"]),
    });
    expect(corroborated.status).toBe("settled");
    expect(corroborated.score).toBe(1);

    const uncorroborated = bindClaimToAcceptance(["prints"], commandClaim);
    expect(uncorroborated.status).toBe("runtime_failed");
    expect(uncorroborated.mismatches.join(" ")).toContain("unverifiable command evidence");
  });

  test("normalizes the terminal prefix and whitespace when matching gates", () => {
    expect(normalizeCommand("terminal:  bun   test ")).toBe("bun test");
    expect(
      bindClaimToAcceptance(["prints"], commandClaim, { corroboratedCommands: new Set(["bun  cli.ts   --version"]) }).status,
    ).toBe("runtime_failed");
  });
});

describe("captured-artifact and self-citation evidence", () => {
  const withEvidence = (evidence: Record<string, string>) => ({
    status: "complete" as const,
    summary: "",
    acceptance: [{ criterionId: "prints", status: "passed" as const, evidenceIds: ["e"], explanation: "" }],
    evidence: [{ id: "e", kind: evidence.kind as "file", locator: evidence.locator, summary: "" }],
  });

  test("accepts a captured output file the worker actually wrote", () => {
    // The supported path: Terra runs `cmd > missions/<id>/evidence/<e>.txt 2>&1`
    // and cites that path, so the proof outlives the run and is checkable.
    const captured = join(tmp, "version-long.txt");
    writeFileSync(captured, "0.1.0\nexit=0\n");
    expect(bindClaimToAcceptance(["prints"], withEvidence({ kind: "file", locator: captured })).status).toBe("settled");
  });

  test("rejects a captured-file citation when the file was never written", () => {
    const missing = join(tmp, "never-captured.txt");
    const result = bindClaimToAcceptance(["prints"], withEvidence({ kind: "file", locator: missing }));
    expect(result.status).toBe("runtime_failed");
    expect(result.mismatches.join(" ")).toContain("unverifiable file evidence");
  });

  test("out:<nodeId> counts only for a node that finished in the run", () => {
    // Previously ANY out:/run: string was accepted verbatim, which was a free
    // pass around evidence checking.
    const claim = withEvidence({ kind: "output", locator: "out:implement" });
    expect(bindClaimToAcceptance(["prints"], claim, { corroboratedNodeIds: new Set(["implement"]) }).status).toBe("settled");
    expect(bindClaimToAcceptance(["prints"], claim, { corroboratedNodeIds: new Set(["other"]) }).status).toBe("runtime_failed");
    expect(bindClaimToAcceptance(["prints"], claim).status).toBe("runtime_failed");
  });
});

describe("author-run claim extraction", () => {
  test("finds the claim nested inside a settlement row", async () => {
    // An AUTHOR child run has no claim of its own: its nodes are an author turn,
    // an admit and a settle. The real claim is nested (as a JSON string) inside
    // the settlement row of its own delegate. Missing this scored every
    // author-over-author rung 0 while the bottom two rungs scored 1.
    const settlementRow = {
      status: "settled",
      score: 1,
      mismatches: "[]",
      claim: JSON.stringify({
        status: "complete",
        summary: "done",
        acceptance: [{ criterionId: "a1", status: "passed", evidenceIds: ["e"], explanation: "" }],
        evidence: [{ id: "e", kind: "file", locator: "package.json", summary: "" }],
      }),
    };
    const exec = async (args: string[]) =>
      args[2] === "impl__settle"
        ? { code: 0, stdout: JSON.stringify(settlementRow), stderr: "" }
        : { code: 0, stdout: "{}", stderr: "" };
    const claim = await fetchChildClaim(
      "run-author",
      { nodes: [{ nodeId: "impl", state: "finished" }, { nodeId: "impl__settle", state: "finished" }] },
      exec,
    );
    expect(claim?.acceptance.map((entry) => entry.criterionId)).toEqual(["a1"]);
  });
});
