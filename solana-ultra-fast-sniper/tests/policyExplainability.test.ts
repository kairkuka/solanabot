import { describe, expect, it } from "vitest";
import { buildPolicyExplainabilitySnapshot } from "../src/app/policyExplainability.js";
import type {
  HardFilterResult,
  NormalizedLiquiditySemantics,
  RiskDecision,
  ScoreBreakdown
} from "../src/core/types.js";

function makeHardFilter(overrides: Partial<HardFilterResult> = {}): HardFilterResult {
  return {
    passed: true,
    reasons: [],
    flags: [],
    checkedAt: Date.now(),
    ...overrides
  };
}

function makeRisk(overrides: Partial<RiskDecision> = {}): RiskDecision {
  return {
    allowed: true,
    reasons: [],
    flags: [],
    evaluatedAt: Date.now(),
    estimatedWorstCaseLossUsd: 0.25,
    requiredSlippageBps: 100,
    ...overrides
  };
}

function makeScore(overrides: Partial<ScoreBreakdown> = {}): ScoreBreakdown {
  return {
    candidateId: "cand_1",
    totalScore: 61,
    factors: [],
    explanations: [],
    liquiditySemanticsAdjustment: 0,
    scoredAt: Date.now(),
    ...overrides
  };
}

function makeSemantics(overrides: Partial<NormalizedLiquiditySemantics> = {}): NormalizedLiquiditySemantics {
  return {
    normalizedLiquiditySol: 22,
    declaredLaunchLiquiditySol: 21,
    observedReserveLiquiditySol: 23,
    liquiditySignalKind: "combined",
    signalAgreement: "aligned",
    confidence: "high",
    launchMechanism: "bonding_curve",
    poolMechanism: "bonding_curve_pool",
    ...overrides
  };
}

describe("buildPolicyExplainabilitySnapshot", () => {
  it("marks caution-only outcome when candidate passes with caution flags", () => {
    const snapshot = buildPolicyExplainabilitySnapshot({
      action: "executed",
      hardFilter: makeHardFilter({
        flags: ["liquidity_signal_divergent"]
      }),
      risk: makeRisk({
        flags: ["liquidity_confidence_low"]
      }),
      score: makeScore(),
      liquiditySemantics: makeSemantics()
    });

    expect(snapshot.gatingOutcome.kind).toBe("caution_only");
    expect(snapshot.gatingOutcome.blockStage).toBe("none");
    expect(snapshot.gatingOutcome.blockReasons).toHaveLength(0);
    expect(snapshot.riskSignals.hardFilterFlags).toContain("liquidity_signal_divergent");
    expect(snapshot.riskSignals.riskFlags).toContain("liquidity_confidence_low");
  });

  it("includes hard-filter reasons and flags for hard-filter blocks", () => {
    const snapshot = buildPolicyExplainabilitySnapshot({
      action: "rejected_hard",
      hardFilter: makeHardFilter({
        passed: false,
        reasons: [
          {
            code: "duplicate_mint",
            message: "Mint already seen in this storage backend"
          }
        ],
        flags: ["liquidity_semantics_unavailable"]
      })
    });

    expect(snapshot.gatingOutcome.kind).toBe("hard_block");
    expect(snapshot.gatingOutcome.blockStage).toBe("hard_filter");
    expect(snapshot.gatingOutcome.blockReasons).toEqual([
      {
        source: "hard_filter",
        code: "duplicate_mint",
        message: "Mint already seen in this storage backend"
      }
    ]);
    expect(snapshot.riskSignals.hardFilterFlags).toContain("liquidity_semantics_unavailable");
  });

  it("includes risk-gating reasons and flags for risk blocks", () => {
    const snapshot = buildPolicyExplainabilitySnapshot({
      action: "rejected_risk",
      hardFilter: makeHardFilter(),
      risk: makeRisk({
        allowed: false,
        reasons: ["Live block: divergent liquidity semantics with low confidence"],
        flags: ["liquidity_signal_divergent", "liquidity_confidence_low"]
      }),
      score: makeScore()
    });

    expect(snapshot.gatingOutcome.kind).toBe("hard_block");
    expect(snapshot.gatingOutcome.blockStage).toBe("risk");
    expect(snapshot.gatingOutcome.blockReasons).toEqual([
      {
        source: "risk",
        message: "Live block: divergent liquidity semantics with low confidence"
      }
    ]);
    expect(snapshot.riskSignals.riskFlags).toEqual(
      expect.arrayContaining(["liquidity_signal_divergent", "liquidity_confidence_low"])
    );
  });

  it("surfaces positive liquidity score delta for aligned high-confidence liquidity", () => {
    const snapshot = buildPolicyExplainabilitySnapshot({
      action: "executed",
      hardFilter: makeHardFilter(),
      risk: makeRisk(),
      score: makeScore({
        liquiditySemanticsAdjustment: 3
      }),
      liquiditySemantics: makeSemantics({
        signalAgreement: "aligned",
        confidence: "high"
      })
    });

    expect(snapshot.scoringAdjustments.liquiditySemanticsDelta).toBe(3);
    expect(snapshot.liquiditySemantics?.signalAgreement).toBe("aligned");
    expect(snapshot.liquiditySemantics?.confidence).toBe("high");
  });

  it("surfaces negative liquidity score delta and mismatch flags for divergent liquidity", () => {
    const snapshot = buildPolicyExplainabilitySnapshot({
      action: "execution_failed",
      hardFilter: makeHardFilter({
        flags: ["liquidity_signal_divergent"]
      }),
      risk: makeRisk({
        flags: ["liquidity_signal_divergent", "liquidity_confidence_low"]
      }),
      score: makeScore({
        liquiditySemanticsAdjustment: -3
      }),
      liquiditySemantics: makeSemantics({
        signalAgreement: "divergent",
        confidence: "low"
      })
    });

    expect(snapshot.scoringAdjustments.liquiditySemanticsDelta).toBeLessThan(0);
    expect(snapshot.riskSignals.hardFilterFlags).toContain("liquidity_signal_divergent");
    expect(snapshot.riskSignals.riskFlags).toContain("liquidity_confidence_low");
    expect(
      (snapshot.liquiditySemantics as Record<string, unknown> | undefined)?.rawLogs
    ).toBeUndefined();
  });
});
