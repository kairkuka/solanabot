import { describe, expect, it } from "vitest";
import {
  filterDecisionHistorySummaries,
  formatDecisionHistorySummaryRows,
  summarizeDecisionHistory,
  toDecisionHistorySummaryRow
} from "../src/app/decisionReporting.js";
import type {
  CandidateDecisionRecord,
  CandidateToken,
  HardFilterResult,
  RiskDecision,
  ScoreBreakdown
} from "../src/core/types.js";

function makeCandidate(overrides: Partial<CandidateToken> = {}): CandidateToken {
  return {
    candidateId: "cand_1",
    sourceProgram: "program",
    mint: "Mint111111111111111111111111111111111111111",
    creator: "Creator11111111111111111111111111111111111",
    detectedAt: Date.now(),
    migrationState: "unknown",
    tags: [],
    rawEventRef: {
      source: "test",
      raw: "{}"
    },
    ...overrides
  };
}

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

function makeDecision(overrides: Partial<CandidateDecisionRecord> = {}): CandidateDecisionRecord {
  return {
    candidate: makeCandidate(),
    hardFilter: makeHardFilter(),
    action: "executed",
    decidedAt: Date.now(),
    ...overrides
  };
}

describe("decision reporting", () => {
  it("maps executed caution-only decision with flags", () => {
    const decision = makeDecision({
      action: "executed",
      policyExplainability: {
        liquiditySemantics: {
          normalizedLiquiditySol: 20,
          liquiditySignalKind: "combined",
          signalAgreement: "aligned",
          confidence: "high",
          launchMechanism: "bonding_curve",
          poolMechanism: "bonding_curve_pool"
        },
        scoringAdjustments: {
          liquiditySemanticsDelta: 1.5,
          totalScore: 65
        },
        riskSignals: {
          hardFilterFlags: ["liquidity_single_signal_medium_confidence"],
          riskFlags: ["liquidity_confidence_low"]
        },
        gatingOutcome: {
          action: "executed",
          kind: "caution_only",
          blockStage: "none",
          blockReasons: []
        }
      }
    });

    const row = toDecisionHistorySummaryRow(decision);
    expect(row.action).toBe("executed");
    expect(row.gatingOutcomeKind).toBe("caution_only");
    expect(row.blockStage).toBe("none");
    expect(row.hardFilterFlags).toContain("liquidity_single_signal_medium_confidence");
    expect(row.riskFlags).toContain("liquidity_confidence_low");
  });

  it("maps hard-filter block with primary reason from hard filter", () => {
    const decision = makeDecision({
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
      }),
      policyExplainability: {
        scoringAdjustments: {},
        riskSignals: {
          hardFilterFlags: ["liquidity_semantics_unavailable"],
          riskFlags: []
        },
        gatingOutcome: {
          action: "rejected_hard",
          kind: "hard_block",
          blockStage: "hard_filter",
          blockReasons: [
            {
              source: "hard_filter",
              code: "duplicate_mint",
              message: "Mint already seen in this storage backend"
            }
          ]
        }
      }
    });

    const row = toDecisionHistorySummaryRow(decision);
    expect(row.action).toBe("rejected_hard");
    expect(row.blockStage).toBe("hard_filter");
    expect(row.primaryGatingReason).toContain("Mint already seen");
  });

  it("maps risk block with primary reason from risk gating", () => {
    const decision = makeDecision({
      action: "rejected_risk",
      score: makeScore({
        totalScore: 58
      }),
      risk: makeRisk({
        allowed: false,
        reasons: ["Live block: divergent liquidity semantics with low confidence"],
        flags: ["liquidity_signal_divergent"]
      }),
      policyExplainability: {
        scoringAdjustments: {
          totalScore: 58
        },
        riskSignals: {
          hardFilterFlags: [],
          riskFlags: ["liquidity_signal_divergent"]
        },
        gatingOutcome: {
          action: "rejected_risk",
          kind: "hard_block",
          blockStage: "risk",
          blockReasons: [
            {
              source: "risk",
              message: "Live block: divergent liquidity semantics with low confidence"
            }
          ]
        }
      }
    });

    const row = toDecisionHistorySummaryRow(decision);
    expect(row.action).toBe("rejected_risk");
    expect(row.blockStage).toBe("risk");
    expect(row.primaryGatingReason).toContain("divergent liquidity semantics");
  });

  it("propagates positive liquidity semantics score delta", () => {
    const decision = makeDecision({
      score: makeScore({
        totalScore: 67,
        liquiditySemanticsAdjustment: 3
      }),
      policyExplainability: {
        scoringAdjustments: {
          totalScore: 67,
          liquiditySemanticsDelta: 3
        },
        riskSignals: {
          hardFilterFlags: [],
          riskFlags: []
        },
        gatingOutcome: {
          action: "executed",
          kind: "clear",
          blockStage: "none",
          blockReasons: []
        }
      }
    });

    const row = toDecisionHistorySummaryRow(decision);
    expect(row.totalScore).toBe(67);
    expect(row.liquiditySemanticsDelta).toBe(3);
  });

  it("gracefully maps legacy decisions without policyExplainability", () => {
    const decision = makeDecision({
      action: "rejected_risk",
      hardFilter: makeHardFilter({
        flags: []
      }),
      score: makeScore({
        totalScore: 52,
        liquiditySemanticsAdjustment: -1.5
      }),
      risk: makeRisk({
        allowed: false,
        reasons: ["Score 52.00 below threshold 60.00"],
        flags: []
      }),
      policyExplainability: undefined
    });

    const row = toDecisionHistorySummaryRow(decision);
    expect(row.action).toBe("rejected_risk");
    expect(row.totalScore).toBe(52);
    expect(row.liquiditySemanticsDelta).toBe(-1.5);
    expect(row.gatingOutcomeKind).toBe("hard_block");
    expect(row.blockStage).toBe("risk");
    expect(row.primaryGatingReason).toContain("below threshold");

    const text = formatDecisionHistorySummaryRows(summarizeDecisionHistory([decision]));
    expect(text).toContain("cand_1");
    expect(text).toContain("action=rejected_risk");
    expect(text).not.toContain("rawLogs");
  });

  it("filters summaries by action", () => {
    const now = Date.now();
    const rows = summarizeDecisionHistory([
      makeDecision({
        action: "executed",
        decidedAt: now
      }),
      makeDecision({
        action: "rejected_hard",
        decidedAt: now - 1_000,
        hardFilter: makeHardFilter({
          passed: false,
          reasons: [
            {
              code: "duplicate_mint",
              message: "Mint already seen in this storage backend"
            }
          ]
        })
      })
    ]);

    const filtered = filterDecisionHistorySummaries(rows, {
      action: "rejected_hard"
    });

    expect(filtered).toHaveLength(1);
    expect(filtered[0]?.action).toBe("rejected_hard");
  });

  it("filters summaries by gating outcome kind", () => {
    const now = Date.now();
    const rows = summarizeDecisionHistory([
      makeDecision({
        action: "executed",
        decidedAt: now,
        policyExplainability: {
          scoringAdjustments: {},
          riskSignals: {
            hardFilterFlags: ["liquidity_signal_divergent"],
            riskFlags: []
          },
          gatingOutcome: {
            action: "executed",
            kind: "caution_only",
            blockStage: "none",
            blockReasons: []
          }
        }
      }),
      makeDecision({
        action: "executed",
        decidedAt: now - 1_000,
        policyExplainability: {
          scoringAdjustments: {},
          riskSignals: {
            hardFilterFlags: [],
            riskFlags: []
          },
          gatingOutcome: {
            action: "executed",
            kind: "clear",
            blockStage: "none",
            blockReasons: []
          }
        }
      })
    ]);

    const filtered = filterDecisionHistorySummaries(rows, {
      gatingOutcomeKind: "caution_only"
    });

    expect(filtered).toHaveLength(1);
    expect(filtered[0]?.gatingOutcomeKind).toBe("caution_only");
  });

  it("filters summaries by mint", () => {
    const rows = summarizeDecisionHistory([
      makeDecision({
        candidate: makeCandidate({
          candidateId: "cand_a",
          mint: "MintAAA11111111111111111111111111111111111"
        })
      }),
      makeDecision({
        candidate: makeCandidate({
          candidateId: "cand_b",
          mint: "MintBBB11111111111111111111111111111111111"
        })
      })
    ]);

    const filtered = filterDecisionHistorySummaries(rows, {
      mint: "MintBBB11111111111111111111111111111111111"
    });

    expect(filtered).toHaveLength(1);
    expect(filtered[0]?.candidateId).toBe("cand_b");
  });

  it("filters summaries by time window", () => {
    const now = Date.now();
    const rows = summarizeDecisionHistory([
      makeDecision({
        candidate: makeCandidate({
          candidateId: "cand_recent"
        }),
        decidedAt: now
      }),
      makeDecision({
        candidate: makeCandidate({
          candidateId: "cand_old"
        }),
        decidedAt: now - 120_000
      })
    ]);

    const filtered = filterDecisionHistorySummaries(rows, {
      decidedAtFrom: now - 10_000
    });

    expect(filtered).toHaveLength(1);
    expect(filtered[0]?.candidateId).toBe("cand_recent");
  });

  it("applies combined filters and supports legacy records", () => {
    const now = Date.now();
    const rows = summarizeDecisionHistory([
      makeDecision({
        candidate: makeCandidate({
          candidateId: "cand_match",
          mint: "MintMATCH111111111111111111111111111111111"
        }),
        action: "rejected_risk",
        decidedAt: now - 2_000,
        score: makeScore({
          totalScore: 54,
          liquiditySemanticsAdjustment: -1.5
        }),
        risk: makeRisk({
          allowed: false,
          reasons: ["Score 54.00 below threshold 60.00"]
        }),
        policyExplainability: undefined
      }),
      makeDecision({
        candidate: makeCandidate({
          candidateId: "cand_other",
          mint: "MintOTHER111111111111111111111111111111111"
        }),
        action: "executed",
        decidedAt: now,
        policyExplainability: {
          scoringAdjustments: {
            totalScore: 66
          },
          riskSignals: {
            hardFilterFlags: [],
            riskFlags: []
          },
          gatingOutcome: {
            action: "executed",
            kind: "clear",
            blockStage: "none",
            blockReasons: []
          }
        }
      })
    ]);

    const filtered = filterDecisionHistorySummaries(rows, {
      action: "rejected_risk",
      blockStage: "risk",
      mint: "MintMATCH111111111111111111111111111111111",
      decidedAtFrom: now - 10_000,
      decidedAtTo: now - 1_000,
      limit: 5
    });

    expect(filtered).toHaveLength(1);
    expect(filtered[0]?.candidateId).toBe("cand_match");
    expect(filtered[0]?.liquiditySemanticsDelta).toBe(-1.5);
    expect(filtered[0]?.gatingOutcomeKind).toBe("hard_block");
    expect(JSON.stringify(filtered[0])).not.toContain("rawLogs");
  });
});
