import { describe, expect, it } from "vitest";
import type { DecisionSummaryExportRow } from "../src/app/decisionReporting.js";
import type { HealthSnapshot } from "../src/core/types.js";
import { runOpsReportCli } from "../src/scripts/opsReportCli.js";

function createBaseRuntime() {
  const health: HealthSnapshot = {
    status: "ok",
    mode: "paper",
    openPositions: 0,
    queueDepth: 0,
    counters: {},
    updatedAt: 1_000
  };

  return {
    async getDecisionSummaryAnalyticsText(): Promise<string> {
      return "decision_analytics: empty";
    },
    async getRecentDecisionSummaryExport(): Promise<DecisionSummaryExportRow[]> {
      return [];
    },
    async getHealthSnapshot(): Promise<HealthSnapshot> {
      return health;
    },
    getSafeConfigText(): string {
      return "PAPER_TRADE=true";
    }
  };
}

describe("ops report CLI", () => {
  it("renders summary help", async () => {
    const runtime = createBaseRuntime();
    const result = await runOpsReportCli(runtime, ["summary"]);

    expect(result.ok).toBe(true);
    expect(result.output).toContain("ops:report subcommands:");
    expect(result.output).toContain("analytics");
    expect(result.output).toContain("npm run ops:report -- export limit=10");
  });

  it("wires analytics subcommand through runtime", async () => {
    let capturedQuery: unknown;
    const runtime = {
      ...createBaseRuntime(),
      async getDecisionSummaryAnalyticsText(query?: unknown): Promise<string> {
        capturedQuery = query;
        return "analytics payload";
      }
    };

    const result = await runOpsReportCli(runtime, [
      "analytics",
      "action=rejected_risk",
      "gating=hard_block",
      "limit=5"
    ]);

    expect(result.ok).toBe(true);
    expect(result.output).toBe("analytics payload");
    expect(capturedQuery).toEqual({
      action: "rejected_risk",
      gatingOutcomeKind: "hard_block",
      limit: 5
    });
  });

  it("wires export subcommand through runtime and keeps output compact", async () => {
    let capturedQuery: unknown;
    const runtime = {
      ...createBaseRuntime(),
      async getRecentDecisionSummaryExport(query?: unknown): Promise<DecisionSummaryExportRow[]> {
        capturedQuery = query;
        return [
          {
            candidateId: "cand_2",
            mint: "Mint111111111111111111111111111111111111111",
            action: "executed",
            totalScore: 77,
            liquiditySemanticsDelta: 1.25,
            hardFilterFlags: ["liquidity_warning"],
            riskFlags: [],
            gatingOutcomeKind: "caution_only",
            blockStage: "none",
            primaryGatingReason: undefined,
            decidedAt: 2
          }
        ];
      }
    };

    const result = await runOpsReportCli(runtime, ["export", "limit=10"]);

    expect(result.ok).toBe(true);
    expect(result.output).toContain("cand_2");
    expect(result.output).toContain("action=executed");
    expect(result.output).not.toContain("rawLogs");
    expect(capturedQuery).toEqual({
      limit: 10
    });
  });

  it("returns health and config outputs", async () => {
    const runtime = createBaseRuntime();

    const healthResult = await runOpsReportCli(runtime, ["health"]);
    const parsedHealth = JSON.parse(healthResult.output) as HealthSnapshot;
    expect(healthResult.ok).toBe(true);
    expect(parsedHealth.status).toBe("ok");
    expect(parsedHealth.mode).toBe("paper");

    const configResult = await runOpsReportCli(runtime, ["config"]);
    expect(configResult.ok).toBe(true);
    expect(configResult.output).toContain("PAPER_TRADE=true");
  });

  it("returns help for unknown subcommand", async () => {
    const runtime = createBaseRuntime();
    const result = await runOpsReportCli(runtime, ["unknown"]);

    expect(result.ok).toBe(false);
    expect(result.output).toContain("Unknown subcommand:");
    expect(result.output).toContain("ops:report subcommands:");
  });

  it("returns invalid-filter usage for analytics", async () => {
    const runtime = createBaseRuntime();
    const result = await runOpsReportCli(runtime, ["analytics", "action=badvalue"]);

    expect(result.ok).toBe(false);
    expect(result.output).toContain("Invalid filters:");
    expect(result.output).toContain("npm run ops:report -- analytics");
  });
});
