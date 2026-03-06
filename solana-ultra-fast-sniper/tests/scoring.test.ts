import { describe, expect, it } from "vitest";
import type { CandidateToken } from "../src/core/types.js";
import { scoreCandidate } from "../src/strategy/scoring.js";

function makeCandidate(overrides: Partial<CandidateToken> = {}): CandidateToken {
  return {
    candidateId: "cand_1",
    sourceProgram: "program",
    mint: "Mint111111111111111111111111111111111111111",
    creator: "Creator11111111111111111111111111111111111",
    detectedAt: Date.now(),
    initialLiquiditySol: 40,
    devAllocationPct: 10,
    top10HolderPct: 35,
    firstBuyerCount: 60,
    sellable: true,
    migrationState: "post",
    tags: [],
    rawEventRef: {
      source: "test",
      raw: "{}"
    },
    ...overrides
  };
}

describe("scoreCandidate", () => {
  it("returns bounded score with factor breakdown", () => {
    const result = scoreCandidate({
      candidate: makeCandidate(),
      nowMs: Date.now()
    });

    expect(result.totalScore).toBeGreaterThanOrEqual(0);
    expect(result.totalScore).toBeLessThanOrEqual(100);
    expect(result.factors).toHaveLength(7);
    expect(result.explanations.length).toBeGreaterThan(0);
  });

  it("scores stronger candidate higher", () => {
    const weak = scoreCandidate({
      candidate: makeCandidate({
        initialLiquiditySol: 1,
        top10HolderPct: 95,
        firstBuyerCount: 1,
        sellable: false,
        migrationState: "unknown"
      }),
      nowMs: Date.now()
    });

    const strong = scoreCandidate({
      candidate: makeCandidate({
        initialLiquiditySol: 120,
        top10HolderPct: 20,
        firstBuyerCount: 90,
        sellable: true,
        migrationState: "post"
      }),
      nowMs: Date.now()
    });

    expect(strong.totalScore).toBeGreaterThan(weak.totalScore);
  });
});
