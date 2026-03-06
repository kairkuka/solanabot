import { describe, expect, it } from "vitest";
import {
  aggregateDecisionSummaryAnalytics,
  filterDecisionHistorySummaries,
  formatDecisionSummaryAnalytics,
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

  it("aggregates action counts correctly", () => {
    const rows = summarizeDecisionHistory([
      makeDecision({ action: "executed" }),
      makeDecision({ action: "executed" }),
      makeDecision({ action: "rejected_hard" }),
      makeDecision({ action: "rejected_risk" }),
      makeDecision({ action: "execution_failed" })
    ]);

    const analytics = aggregateDecisionSummaryAnalytics(rows);
    expect(analytics.totalRows).toBe(5);
    expect(analytics.countsByAction.executed).toBe(2);
    expect(analytics.countsByAction.rejected_hard).toBe(1);
    expect(analytics.countsByAction.rejected_risk).toBe(1);
    expect(analytics.countsByAction.execution_failed).toBe(1);
  });

  it("aggregates gating outcome and block stage counts", () => {
    const rows = summarizeDecisionHistory([
      makeDecision({
        action: "executed",
        policyExplainability: {
          scoringAdjustments: {},
          riskSignals: { hardFilterFlags: [], riskFlags: [] },
          gatingOutcome: {
            action: "executed",
            kind: "clear",
            blockStage: "none",
            blockReasons: []
          }
        }
      }),
      makeDecision({
        action: "executed",
        policyExplainability: {
          scoringAdjustments: {},
          riskSignals: { hardFilterFlags: ["liquidity_confidence_low"], riskFlags: [] },
          gatingOutcome: {
            action: "executed",
            kind: "caution_only",
            blockStage: "none",
            blockReasons: []
          }
        }
      }),
      makeDecision({
        action: "rejected_hard",
        hardFilter: makeHardFilter({
          passed: false,
          reasons: [{ code: "duplicate_mint", message: "Mint already seen" }]
        })
      }),
      makeDecision({
        action: "rejected_risk",
        risk: makeRisk({
          allowed: false,
          reasons: ["Live block: divergent liquidity semantics with low confidence"]
        })
      })
    ]);

    const analytics = aggregateDecisionSummaryAnalytics(rows);
    expect(analytics.countsByGatingOutcomeKind.clear).toBe(1);
    expect(analytics.countsByGatingOutcomeKind.caution_only).toBe(1);
    expect(analytics.countsByGatingOutcomeKind.hard_block).toBe(2);
    expect(analytics.countsByBlockStage.none).toBe(2);
    expect(analytics.countsByBlockStage.hard_filter).toBe(1);
    expect(analytics.countsByBlockStage.risk).toBe(1);
  });

  it("ranks top gating reasons and flags", () => {
    const rows = summarizeDecisionHistory([
      makeDecision({
        action: "rejected_risk",
        hardFilter: makeHardFilter({
          flags: ["liquidity_semantics_unavailable"]
        }),
        risk: makeRisk({
          allowed: false,
          reasons: ["reason_a"],
          flags: ["risk_flag_x", "risk_flag_y"]
        }),
        policyExplainability: {
          scoringAdjustments: {},
          riskSignals: {
            hardFilterFlags: ["liquidity_semantics_unavailable"],
            riskFlags: ["risk_flag_x", "risk_flag_y"]
          },
          gatingOutcome: {
            action: "rejected_risk",
            kind: "hard_block",
            blockStage: "risk",
            blockReasons: [{ source: "risk", message: "reason_a" }]
          }
        }
      }),
      makeDecision({
        action: "rejected_risk",
        hardFilter: makeHardFilter({
          flags: ["liquidity_semantics_unavailable"]
        }),
        risk: makeRisk({
          allowed: false,
          reasons: ["reason_b"],
          flags: ["risk_flag_x"]
        }),
        policyExplainability: {
          scoringAdjustments: {},
          riskSignals: {
            hardFilterFlags: ["liquidity_semantics_unavailable"],
            riskFlags: ["risk_flag_x"]
          },
          gatingOutcome: {
            action: "rejected_risk",
            kind: "hard_block",
            blockStage: "risk",
            blockReasons: [{ source: "risk", message: "reason_b" }]
          }
        }
      }),
      makeDecision({
        action: "rejected_risk",
        risk: makeRisk({
          allowed: false,
          reasons: ["reason_a"],
          flags: ["risk_flag_z"]
        }),
        policyExplainability: {
          scoringAdjustments: {},
          riskSignals: {
            hardFilterFlags: [],
            riskFlags: ["risk_flag_z"]
          },
          gatingOutcome: {
            action: "rejected_risk",
            kind: "hard_block",
            blockStage: "risk",
            blockReasons: [{ source: "risk", message: "reason_a" }]
          }
        }
      })
    ]);

    const analytics = aggregateDecisionSummaryAnalytics(rows, 3);
    expect(analytics.topPrimaryGatingReasons[0]).toEqual({ reason: "reason_a", count: 2 });
    expect(analytics.topHardFilterFlags[0]).toEqual({
      flag: "liquidity_semantics_unavailable",
      count: 2
    });
    expect(analytics.topRiskFlags[0]).toEqual({ flag: "risk_flag_x", count: 2 });
  });

  it("computes liquidity semantics delta stats with missing values handled gracefully", () => {
    const rows = summarizeDecisionHistory([
      makeDecision({
        score: makeScore({
          liquiditySemanticsAdjustment: 2
        })
      }),
      makeDecision({
        score: makeScore({
          liquiditySemanticsAdjustment: -1.5
        })
      }),
      makeDecision({
        score: makeScore({
          liquiditySemanticsAdjustment: 0
        })
      }),
      makeDecision({
        score: undefined
      })
    ]);

    const analytics = aggregateDecisionSummaryAnalytics(rows);
    expect(analytics.liquiditySemanticsDelta.positiveCount).toBe(1);
    expect(analytics.liquiditySemanticsDelta.negativeCount).toBe(1);
    expect(analytics.liquiditySemanticsDelta.zeroOrMissingCount).toBe(2);
    expect(analytics.liquiditySemanticsDelta.averageDelta).toBeCloseTo(0.1666666);
    expect(analytics.liquiditySemanticsDelta.minDelta).toBe(-1.5);
    expect(analytics.liquiditySemanticsDelta.maxDelta).toBe(2);
  });

  it("aggregates filtered subsets deterministically", () => {
    const now = Date.now();
    const rows = summarizeDecisionHistory([
      makeDecision({
        action: "rejected_risk",
        candidate: makeCandidate({ mint: "MintA11111111111111111111111111111111111111" }),
        decidedAt: now - 2_000,
        risk: makeRisk({
          allowed: false,
          reasons: ["reason_a"]
        }),
        score: makeScore({
          liquiditySemanticsAdjustment: -3
        })
      }),
      makeDecision({
        action: "executed",
        candidate: makeCandidate({ mint: "MintA11111111111111111111111111111111111111" }),
        decidedAt: now - 500,
        score: makeScore({
          liquiditySemanticsAdjustment: 1.5
        }),
        policyExplainability: {
          scoringAdjustments: {
            liquiditySemanticsDelta: 1.5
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
      }),
      makeDecision({
        action: "rejected_hard",
        candidate: makeCandidate({ mint: "MintB11111111111111111111111111111111111111" }),
        decidedAt: now - 100,
        hardFilter: makeHardFilter({
          passed: false,
          reasons: [{ code: "duplicate_mint", message: "duplicate" }]
        })
      })
    ]);

    const filtered = filterDecisionHistorySummaries(rows, {
      mint: "MintA11111111111111111111111111111111111111",
      decidedAtFrom: now - 10_000,
      decidedAtTo: now - 100,
      action: ["rejected_risk", "executed"]
    });
    const analytics = aggregateDecisionSummaryAnalytics(filtered);

    expect(analytics.totalRows).toBe(2);
    expect(analytics.countsByAction.rejected_risk).toBe(1);
    expect(analytics.countsByAction.executed).toBe(1);
    expect(analytics.countsByAction.rejected_hard).toBe(0);
    expect(analytics.liquiditySemanticsDelta.positiveCount).toBe(1);
    expect(analytics.liquiditySemanticsDelta.negativeCount).toBe(1);
    expect(JSON.stringify(analytics)).not.toContain("rawLogs");
  });

  it("formats empty analytics cleanly", () => {
    const analytics = aggregateDecisionSummaryAnalytics([]);
    const text = formatDecisionSummaryAnalytics(analytics);
    expect(text).toBe("decision_analytics: empty");
  });

  it("formats populated analytics in compact deterministic form", () => {
    const rows = summarizeDecisionHistory([
      makeDecision({
        action: "rejected_risk",
        risk: makeRisk({
          allowed: false,
          reasons: ["reason_a"],
          flags: ["risk_flag_1"]
        }),
        hardFilter: makeHardFilter({
          flags: ["hard_flag_1"]
        }),
        score: makeScore({
          liquiditySemanticsAdjustment: -2
        }),
        policyExplainability: {
          scoringAdjustments: {
            liquiditySemanticsDelta: -2
          },
          riskSignals: {
            hardFilterFlags: ["hard_flag_1"],
            riskFlags: ["risk_flag_1"]
          },
          gatingOutcome: {
            action: "rejected_risk",
            kind: "hard_block",
            blockStage: "risk",
            blockReasons: [{ source: "risk", message: "reason_a" }]
          }
        }
      }),
      makeDecision({
        action: "executed",
        score: makeScore({
          liquiditySemanticsAdjustment: 1
        }),
        policyExplainability: {
          scoringAdjustments: {
            liquiditySemanticsDelta: 1
          },
          riskSignals: {
            hardFilterFlags: ["hard_flag_2"],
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
        action: "rejected_risk",
        risk: makeRisk({
          allowed: false,
          reasons: ["reason_b"],
          flags: ["risk_flag_2"]
        }),
        score: makeScore({
          liquiditySemanticsAdjustment: 0
        }),
        policyExplainability: {
          scoringAdjustments: {
            liquiditySemanticsDelta: 0
          },
          riskSignals: {
            hardFilterFlags: [],
            riskFlags: ["risk_flag_2"]
          },
          gatingOutcome: {
            action: "rejected_risk",
            kind: "hard_block",
            blockStage: "risk",
            blockReasons: [{ source: "risk", message: "reason_b" }]
          }
        }
      }),
      makeDecision({
        action: "execution_failed",
        risk: makeRisk({
          flags: ["risk_flag_3"]
        }),
        policyExplainability: {
          scoringAdjustments: {},
          riskSignals: {
            hardFilterFlags: [],
            riskFlags: ["risk_flag_3"]
          },
          gatingOutcome: {
            action: "execution_failed",
            kind: "caution_only",
            blockStage: "none",
            blockReasons: []
          }
        }
      })
    ]);

    const analytics = aggregateDecisionSummaryAnalytics(rows, 5);
    const text = formatDecisionSummaryAnalytics(analytics);

    expect(text).toContain("total=4");
    expect(text).toContain("actions: executed=1 execution_failed=1 rejected_hard=0 rejected_risk=2");
    expect(text).toContain("gating: clear=0 caution_only=2 hard_block=2");
    expect(text).toContain("block_stages: none=2 hard_filter=0 risk=2");
    expect(text).toContain("top_reasons:");
    expect(text).toContain("hard_flags:");
    expect(text).toContain("risk_flags:");
    expect(text).toContain("liq_delta:");
    expect(text).not.toContain("rawLogs");
  });
});
