import { describe, expect, it } from "vitest";
import type { CandidateToken, NormalizedLiquiditySemantics } from "../src/core/types.js";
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

  it("adds a modest boost for aligned high-confidence combined liquidity signal", () => {
    const candidate = makeCandidate({
      initialLiquiditySol: 18,
      top10HolderPct: 45,
      firstBuyerCount: 35
    });

    const base = scoreCandidate({
      candidate,
      nowMs: Date.now()
    });

    const semantics: NormalizedLiquiditySemantics = {
      normalizedLiquiditySol: 18,
      liquiditySignalKind: "combined",
      signalAgreement: "aligned",
      confidence: "high",
      launchMechanism: "bonding_curve",
      poolMechanism: "bonding_curve_pool"
    };

    const boosted = scoreCandidate({
      candidate,
      liquiditySemantics: semantics,
      nowMs: Date.now()
    });

    expect(boosted.totalScore).toBeGreaterThan(base.totalScore);
    expect(boosted.liquiditySemanticsAdjustment).toBeGreaterThan(0);
    expect(boosted.liquiditySemanticsAdjustment).toBeLessThanOrEqual(3);
  });

  it("penalizes divergent liquidity semantics", () => {
    const candidate = makeCandidate({
      initialLiquiditySol: 25,
      top10HolderPct: 40,
      firstBuyerCount: 40
    });

    const semantics: NormalizedLiquiditySemantics = {
      normalizedLiquiditySol: 25,
      declaredLaunchLiquiditySol: 12,
      observedReserveLiquiditySol: 40,
      liquiditySignalKind: "combined",
      signalAgreement: "divergent",
      confidence: "low",
      launchMechanism: "bonding_curve",
      poolMechanism: "amm_pool"
    };

    const base = scoreCandidate({
      candidate,
      nowMs: Date.now()
    });
    const penalized = scoreCandidate({
      candidate,
      liquiditySemantics: semantics,
      nowMs: Date.now()
    });

    expect(penalized.totalScore).toBeLessThan(base.totalScore);
    expect(penalized.liquiditySemanticsAdjustment).toBeLessThan(0);
  });

  it("handles unavailable liquidity semantics conservatively without crashing", () => {
    const candidate = makeCandidate({
      initialLiquiditySol: undefined
    });

    const semantics: NormalizedLiquiditySemantics = {
      liquiditySignalKind: "unavailable",
      signalAgreement: "unavailable",
      confidence: "unavailable",
      launchMechanism: "unknown",
      poolMechanism: "unknown"
    };

    const scored = scoreCandidate({
      candidate,
      liquiditySemantics: semantics,
      nowMs: Date.now()
    });

    expect(scored.totalScore).toBeGreaterThanOrEqual(0);
    expect(scored.totalScore).toBeLessThanOrEqual(100);
    expect(scored.liquiditySemanticsAdjustment).toBeLessThanOrEqual(0);
  });

  it("treats medium-confidence single-signal liquidity as modest and non-maximal", () => {
    const candidate = makeCandidate({
      initialLiquiditySol: 16,
      top10HolderPct: 50,
      firstBuyerCount: 30
    });

    const semantics: NormalizedLiquiditySemantics = {
      normalizedLiquiditySol: 16,
      liquiditySignalKind: "declared",
      signalAgreement: "single_signal",
      confidence: "medium",
      launchMechanism: "bonding_curve",
      poolMechanism: "unknown"
    };

    const base = scoreCandidate({
      candidate,
      nowMs: Date.now()
    });
    const adjusted = scoreCandidate({
      candidate,
      liquiditySemantics: semantics,
      nowMs: Date.now()
    });

    const delta = adjusted.totalScore - base.totalScore;
    expect(delta).toBeGreaterThan(0);
    expect(delta).toBeLessThan(2);
    expect(adjusted.liquiditySemanticsAdjustment).toBeGreaterThan(0);
    expect(adjusted.liquiditySemanticsAdjustment).toBeLessThan(1);
  });
});
