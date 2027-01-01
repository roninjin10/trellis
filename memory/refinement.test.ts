import { expect, test } from "bun:test";
import { refinementEvidence } from "./policy";

// Two-sided 95% reference values in thousandths from arc3/report.py, for n=2..32.
// The last entry exercises the conservative df=30 cap for a larger sample.
const criticalValues = [
  12706, 4303, 3182, 2776, 2571, 2447, 2365, 2306, 2262, 2228,
  2201, 2179, 2160, 2145, 2131, 2120, 2110, 2101, 2093, 2086,
  2080, 2074, 2069, 2064, 2060, 2056, 2052, 2048, 2045, 2042, 2042,
];

for (const [index, t] of criticalValues.entries()) {
  const n = index + 2;
  test(`paired promotion agrees with the integer model for all ${n}-game score histograms`, () => {
    let checked = 0;
    // One canonical ordering of every multiset of deltas {-1, 0, 1, 4} / 8.
    for (let losses = 0; losses <= n; losses++) {
      for (let ties = 0; ties <= n - losses; ties++) {
        for (let gains = 0; gains <= n - losses - ties; gains++) {
          const jumps = n - losses - ties - gains;
          const rows = [
            ...Array<number>(losses).fill(1 / 8),
            ...Array<number>(ties).fill(2 / 8),
            ...Array<number>(gains).fill(3 / 8),
            ...Array<number>(jumps).fill(6 / 8),
          ].map((candidate, i) => ({ id: String(i), baseline: 2 / 8, candidate }));

          // In eighths, D = n*sum(x²) - sum(x)² = sum over pairs of (xi - xj)².
          // A positive lower bound requires S > 0 and S²(n-1) > (t/1000)² D.
          // Squaring keeps the decision exact here (both sides below 2^53).
          const sum = gains + 4 * jumps - losses;
          const dispersion = n * (losses + gains + 16 * jumps) - sum ** 2;
          const positive = sum > 0 && (1000 * sum) ** 2 * (n - 1) > t ** 2 * dispersion;
          const lower = (sum - (t / 1000) * Math.sqrt(dispersion / (n - 1))) / (8 * n);
          const label = `losses=${losses} ties=${ties} gains=${gains} jumps=${jumps}`;
          // Small suites must fail by default. Lower the minimum to exercise their t bounds too.
          if (n < 17) expect(refinementEvidence(rows).promote, label).toBeFalse();
          const result = n < 17 ? refinementEvidence(rows, 2) : refinementEvidence(rows);
          expect(result.promote, label).toBe(positive && 4 * losses <= n);
          expect(result.regressions, label).toBe(losses);
          expect(result.meanDelta, label).toBe(sum / (8 * n));
          expect(result.lower95, label).toBeCloseTo(lower, 12);
          checked++;
        }
      }
    }
    expect(checked).toBe(((n + 3) * (n + 2) * (n + 1)) / 6);
  });
}

test("a zero lower bound blocks promotion even when all 17 games improved", () => {
  // In units of 1/512, sixteen 28s and one 453 give mean 53 and SE 25.
  // At df=16 the margin is exactly 2.120 * 25 = 53. Shift only the mean.
  for (const shift of [-1, 0, 1]) {
    const rows = Array.from({ length: 17 }, (_, i) => ({
      id: String(i),
      baseline: 0,
      candidate: ((i === 0 ? 453 : 28) + shift) / 512,
    }));
    expect(refinementEvidence(rows)).toMatchObject({
      lower95: shift / 512, regressions: 0, promote: shift > 0,
    });
  }
});

test("the same marginal scores can clear or miss the gate depending on the pairing", () => {
  // Each swap replaces two +1/8 gains by +7/8 and -5/8, preserving the mean.
  const rows = Array.from({ length: 20 }, (_, i) => ({
    id: String(i),
    baseline: i < 10 ? 0 : 0.75,
    candidate: i < 10 ? 0.125 : 0.875,
  }));
  for (const i of [0, 1]) {
    [rows[i].candidate, rows[i + 10].candidate] = [rows[i + 10].candidate, rows[i].candidate];
    const result = refinementEvidence(rows);
    expect(result.meanDelta).toBe(0.125);
    expect(result.regressions).toBe(i + 1);
    expect(result.promote).toBe(i === 0);
    expect(refinementEvidence([...rows].reverse())).toEqual(result);
  }
});

test("default and custom minimums gate even unanimous gains at the exact sample size", () => {
  const rows = Array.from({ length: 17 }, (_, i) => ({ id: String(i), baseline: 0, candidate: 1 }));
  expect(refinementEvidence(rows.slice(1))).toMatchObject({ n: 16, promote: false });
  expect(refinementEvidence(rows.slice(1), 16)).toMatchObject({ n: 16, promote: true, lower95: 1 });
  expect(refinementEvidence(rows)).toMatchObject({ n: 17, promote: true, lower95: 1 });
  expect(refinementEvidence(rows, 18)).toMatchObject({ n: 17, promote: false });
});

test("nonfinite scores on either side invalidate an otherwise promotable suite", () => {
  const rows = Array.from({ length: 17 }, (_, i) => ({ id: String(i), baseline: 0, candidate: 1 }));
  for (const side of ["baseline", "candidate"]) {
    for (const score of [NaN, Infinity, -Infinity]) {
      const last = { id: "last", baseline: 0, candidate: 1, [side]: score };
      expect(() => refinementEvidence([...rows, last])).toThrow(TypeError);
    }
  }
});
