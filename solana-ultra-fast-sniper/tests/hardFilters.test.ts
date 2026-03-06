import { describe, expect, it } from "vitest";
import type { CandidateToken, CreatorStats } from "../src/core/types.js";
import { runHardFilters } from "../src/strategy/hardFilters.js";

function candidate(overrides: Partial<CandidateToken> = {}): CandidateToken {
  return {
    candidateId: "cand_1",
    sourceProgram: "program",
    mint: "Mint111111111111111111111111111111111111111",
    creator: "Creator11111111111111111111111111111111111",
    detectedAt: 1,
    initialLiquiditySol: 25,
    devAllocationPct: 10,
    top10HolderPct: 45,
    firstBuyerCount: 50,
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

describe("runHardFilters", () => {
  it("passes a valid candidate", () => {
    const result = runHardFilters({
      candidate: candidate(),
      duplicateMint: false,
      minLiquiditySol: 10,
      maxDevAllocationPct: 20,
      maxTop10Pct: 70,
      minFirstBuyers: 10,
      nowMs: Date.now()
    });

    expect(result.passed).toBe(true);
    expect(result.reasons).toHaveLength(0);
  });

  it("rejects duplicate mint and blacklisted creator", () => {
    const creatorStats: CreatorStats = {
      creator: "Creator11111111111111111111111111111111111",
      seen: 5,
      hardRejects: 1,
      riskRejects: 1,
      executionFailures: 2,
      successfulTrades: 0,
      blacklisted: true,
      cooldownUntil: Date.now() + 10_000,
      updatedAt: Date.now()
    };

    const result = runHardFilters({
      candidate: candidate({ sellable: false, initialLiquiditySol: 1 }),
      duplicateMint: true,
      creatorStats,
      minLiquiditySol: 10,
      maxDevAllocationPct: 20,
      maxTop10Pct: 70,
      minFirstBuyers: 10,
      nowMs: Date.now()
    });

    expect(result.passed).toBe(false);
    expect(result.reasons.map((reason) => reason.code)).toEqual(
      expect.arrayContaining([
        "duplicate_mint",
        "creator_blacklisted",
        "creator_cooldown",
        "insufficient_liquidity",
        "not_sellable"
      ])
    );
  });
});
