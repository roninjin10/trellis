import { describe, expect, test } from "bun:test";
import { candidateSchema } from "./candidate";

describe("optimization candidates", () => {
  test("accepts bounded prompt addenda", () => expect(candidateSchema.parse({ id: "objects-v1", hypothesis: "track objects" }).fableAddendum).toBe(""));
  test("rejects unknown executable configuration", () => expect(() => candidateSchema.parse({ id: "x", hypothesis: "x", command: "rm" })).toThrow());
  test("rejects path-like ids", () => expect(() => candidateSchema.parse({ id: "../x", hypothesis: "x" })).toThrow());
  test("bounds prompt growth", () => expect(() => candidateSchema.parse({ id: "x", hypothesis: "x", solAddendum: "x".repeat(8_001) })).toThrow());
});
