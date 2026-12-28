import assert from "node:assert/strict";
import { refinementEvidence } from "../memory/policy.ts";

// A sampled round with steady gains and a full suite with too many regressions.
for (const [n, regressions, promote] of [[17, 0, true], [25, 7, false]]) {
  const rows = Array.from({ length: n }, (_, i) => ({
    id: String(i), baseline: 0.5, candidate: i < regressions ? 0.375 : 0.75,
  }));
  const mean = ((n - regressions) * 0.25 - regressions * 0.125) / n;
  const variance = (regressions * (-0.125 - mean) ** 2 + (n - regressions) * (0.25 - mean) ** 2) / (n - 1);
  const expectedLower = mean - (n === 17 ? 2.120 : 2.064) * Math.sqrt(variance / n);
  function check(result) {
    assert.equal(result.promote, promote);
    assert.equal(result.regressions, regressions);
    assert.equal(result.meanDelta, mean);
    assert.ok(Math.abs(result.lower95 - expectedLower) < 1e-12);
  }

  check(refinementEvidence(rows));
  const iterations = 50_000;
  function sample() {
    let promotions = 0;
    const start = performance.now();
    for (let i = 0; i < iterations; i++) promotions += Number(refinementEvidence(rows).promote);
    const elapsed = performance.now() - start;
    assert.equal(promotions, promote ? iterations : 0);
    return elapsed * 1000 / iterations;
  }

  sample();
  const samplesUs = Array.from({ length: 9 }, sample);
  const medianUs = [...samplesUs].sort((a, b) => a - b)[4];
  console.log(JSON.stringify({ bun: Bun.version, pairs: n, iterations, medianUs, samplesUs }));
}
