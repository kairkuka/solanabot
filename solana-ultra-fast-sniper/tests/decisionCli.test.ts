import { describe, expect, it } from "vitest";
import type { DecisionSummaryExportRow } from "../src/app/decisionReporting.js";
import { runDecisionAnalyticsCli, runDecisionExportCli } from "../src/scripts/decisionCli.js";

describe("decision CLI helpers", () => {
  it("runs analytics CLI path with parsed filters", async () => {
    let capturedQuery: unknown;
    const runtime = {
      async getDecisionSummaryAnalyticsText(query?: unknown): Promise<string> {
        capturedQuery = query;
        return "decision_analytics: empty";
      },
      async getRecentDecisionSummaryExport(): Promise<DecisionSummaryExportRow[]> {
        throw new Error("not expected");
      }
    };

    const result = await runDecisionAnalyticsCli(
      runtime,
      ["action=rejected_risk", "limit=5", "from=1000", "to=2000"]
    );

    expect(result.ok).toBe(true);
    expect(result.output).toBe("decision_analytics: empty");
    expect(capturedQuery).toEqual({
      action: "rejected_risk",
      limit: 5,
      decidedAtFrom: 1000,
      decidedAtTo: 2000
    });
  });

  it("runs export CLI path and renders compact rows", async () => {
    let capturedQuery: unknown;
    const runtime = {
      async getDecisionSummaryAnalyticsText(): Promise<string> {
        throw new Error("not expected");
      },
      async getRecentDecisionSummaryExport(query?: unknown): Promise<DecisionSummaryExportRow[]> {
        capturedQuery = query;
        return [
          {
            candidateId: "cand_1",
            mint: "Mint111111111111111111111111111111111111111",
            action: "executed",
            totalScore: 65,
            liquiditySemanticsDelta: 1.5,
            hardFilterFlags: [],
            riskFlags: [],
            gatingOutcomeKind: "clear",
            blockStage: "none",
            primaryGatingReason: undefined,
            decidedAt: 1
          }
        ];
      }
    };

    const result = await runDecisionExportCli(runtime, ["limit=10"]);
    expect(result.ok).toBe(true);
    expect(result.output).toContain("cand_1");
    expect(result.output).toContain("action=executed");
    expect(result.output).not.toContain("rawLogs");
    expect(capturedQuery).toEqual({
      limit: 10
    });
  });

  it("returns usage help on invalid analytics filters", async () => {
    const runtime = {
      async getDecisionSummaryAnalyticsText(): Promise<string> {
        throw new Error("not expected");
      },
      async getRecentDecisionSummaryExport(): Promise<DecisionSummaryExportRow[]> {
        throw new Error("not expected");
      }
    };

    const result = await runDecisionAnalyticsCli(runtime, ["action=badvalue"]);
    expect(result.ok).toBe(false);
    expect(result.output).toContain("Invalid filters:");
    expect(result.output).toContain("npm run decision:analytics --");
  });

  it("returns readable export empty-state text", async () => {
    const runtime = {
      async getDecisionSummaryAnalyticsText(): Promise<string> {
        throw new Error("not expected");
      },
      async getRecentDecisionSummaryExport(): Promise<DecisionSummaryExportRow[]> {
        return [];
      }
    };

    const result = await runDecisionExportCli(runtime, []);
    expect(result.ok).toBe(true);
    expect(result.output).toBe("No candidate decisions yet");
  });
});
