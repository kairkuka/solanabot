import { describe, expect, it } from "vitest";
import { formatDecisionHistorySummaryRows, summarizeDecisionHistory } from "../src/app/decisionReporting.js";
import type { CandidateDecisionRecord, CandidateToken, HardFilterResult } from "../src/core/types.js";
import {
  buildDecisionCommandReply,
  parseDecisionSummaryExportQuery
} from "../src/telegram/commands.js";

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

function makeLegacyDecision(overrides: Partial<CandidateDecisionRecord> = {}): CandidateDecisionRecord {
  return {
    candidate: makeCandidate(),
    hardFilter: makeHardFilter(),
    action: "rejected_risk",
    score: {
      candidateId: "cand_1",
      totalScore: 52,
      factors: [],
      explanations: [],
      liquiditySemanticsAdjustment: -1.5,
      scoredAt: Date.now()
    },
    risk: {
      allowed: false,
      reasons: ["Score 52.00 below threshold 60.00"],
      flags: [],
      evaluatedAt: Date.now(),
      estimatedWorstCaseLossUsd: 0.3,
      requiredSlippageBps: 100
    },
    decidedAt: Date.now(),
    ...overrides
  };
}

describe("telegram decision command helpers", () => {
  it("analytics command happy path forwards parsed query", async () => {
    let capturedQuery: unknown;
    const reply = await buildDecisionCommandReply(
      "decision_analytics",
      "/decision_analytics action=executed limit=7",
      async (query) => {
        capturedQuery = query;
        return "analytics_text";
      }
    );

    expect(reply).toBe("analytics_text");
    expect(capturedQuery).toEqual({
      action: "executed",
      limit: 7
    });
  });

  it("export command happy path forwards parsed query", async () => {
    let capturedQuery: unknown;
    const reply = await buildDecisionCommandReply(
      "decision_export",
      "/decision_export mint=MintAAA11111111111111111111111111111111111",
      async (query) => {
        capturedQuery = query;
        return "export_text";
      }
    );

    expect(reply).toBe("export_text");
    expect(capturedQuery).toEqual({
      mint: "MintAAA11111111111111111111111111111111111"
    });
  });

  it("parses filtered export query surface", () => {
    const parsed = parseDecisionSummaryExportQuery(
      "/decision_export action=rejected_risk block=risk gating=hard_block mint=Mint111111111111111111111111111111111111111 limit=25"
    );

    expect(parsed.errors).toHaveLength(0);
    expect(parsed.query).toEqual({
      action: "rejected_risk",
      blockStage: "risk",
      gatingOutcomeKind: "hard_block",
      mint: "Mint111111111111111111111111111111111111111",
      limit: 25
    });
  });

  it("returns clear empty-state response when resolver provides empty result", async () => {
    const analyticsReply = await buildDecisionCommandReply(
      "decision_analytics",
      "/decision_analytics",
      async () => "decision_analytics: empty"
    );
    const exportReply = await buildDecisionCommandReply(
      "decision_export",
      "/decision_export action=executed",
      async () => "No candidate decisions yet"
    );

    expect(analyticsReply).toBe("decision_analytics: empty");
    expect(exportReply).toBe("No candidate decisions yet");
  });

  it("legacy decision fallback still renders safely for export reply", async () => {
    const legacyRows = summarizeDecisionHistory([makeLegacyDecision()]);
    const rendered = formatDecisionHistorySummaryRows(legacyRows);
    const reply = await buildDecisionCommandReply(
      "decision_export",
      "/decision_export action=rejected_risk",
      async () => rendered
    );

    expect(reply).toContain("cand_1");
    expect(reply).toContain("action=rejected_risk");
    expect(reply).not.toContain("rawLogs");
  });

  it("returns filter usage guidance for invalid filter tokens", async () => {
    const reply = await buildDecisionCommandReply(
      "decision_export",
      "/decision_export action=badvalue unknown=foo",
      async () => "should_not_happen"
    );

    expect(reply).toContain("Invalid filters:");
    expect(reply).toContain("Usage: /decision_export");
  });
});
