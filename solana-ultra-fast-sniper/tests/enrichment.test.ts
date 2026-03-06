import { describe, expect, it } from "vitest";
import pino from "pino";
import { CandidateEnricher } from "../src/blockchain/enrichment.js";
import type { EnrichmentStep } from "../src/blockchain/enrichmentTypes.js";
import { createCreatorStatsEnrichmentStep } from "../src/blockchain/enrichers/creatorStatsEnricher.js";
import {
  createFirstBuyerEnrichmentStep,
  extractFirstBuyerCountFromLogs
} from "../src/blockchain/enrichers/firstBuyerEnricher.js";
import {
  createLiquidityEnrichmentStep
} from "../src/blockchain/enrichers/liquidityEnricher.js";
import { createTopHolderEnrichmentStep } from "../src/blockchain/enrichers/topHolderEnricher.js";
import type { CandidateToken } from "../src/core/types.js";

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function createTestLogger() {
  return pino({ level: "silent" });
}

function makeCandidate(overrides: Partial<CandidateToken> = {}): CandidateToken {
  return {
    candidateId: "cand_enrich",
    sourceProgram: "11111111111111111111111111111111",
    mint: "So11111111111111111111111111111111111111112",
    creator: "11111111111111111111111111111111",
    detectedAt: Date.now(),
    migrationState: "pre",
    tags: ["parsed"],
    rawEventRef: {
      source: "test.logs",
      signature: "sig_1",
      slot: 1,
      raw: JSON.stringify({
        programId: "11111111111111111111111111111111",
        signature: "sig_1",
        slot: 1,
        err: null,
        logs: ["Program log: liquidity_sol=21.5", "Program log: first_buyers=13"]
      })
    },
    ...overrides
  };
}

describe("enrichment orchestrator", () => {
  it("runs enrichment steps in deterministic order", async () => {
    const order: string[] = [];
    const steps: EnrichmentStep[] = [
      {
        stepId: "a",
        timeoutMs: 50,
        async run() {
          order.push("a");
          return {
            patch: {
              firstBuyerCount: 3
            }
          };
        }
      },
      {
        stepId: "b",
        timeoutMs: 50,
        async run() {
          order.push("b");
          return {
            patch: {
              top10HolderPct: 44
            }
          };
        }
      }
    ];

    const enricher = new CandidateEnricher({
      logger: createTestLogger(),
      steps
    });

    const out = await enricher.enrich({ candidate: makeCandidate() });
    expect(order).toEqual(["a", "b"]);
    expect(out.candidate.firstBuyerCount).toBe(3);
    expect(out.candidate.top10HolderPct).toBe(44);
  });

  it("continues after a failing step", async () => {
    const steps: EnrichmentStep[] = [
      {
        stepId: "broken",
        timeoutMs: 50,
        async run() {
          throw new Error("broken enrichment");
        }
      },
      {
        stepId: "next",
        timeoutMs: 50,
        async run() {
          return {
            patch: {
              firstBuyerCount: 20
            }
          };
        }
      }
    ];

    const enricher = new CandidateEnricher({
      logger: createTestLogger(),
      steps
    });

    const out = await enricher.enrich({ candidate: makeCandidate() });
    expect(out.candidate.firstBuyerCount).toBe(20);
    expect(out.trace.failures.some((item) => item.stepId === "broken")).toBe(true);
  });

  it("handles timeout and continues remaining steps", async () => {
    const steps: EnrichmentStep[] = [
      {
        stepId: "slow",
        timeoutMs: 5,
        async run() {
          await sleep(25);
          return {
            patch: {
              firstBuyerCount: 2
            }
          };
        }
      },
      {
        stepId: "fast",
        timeoutMs: 50,
        async run() {
          return {
            patch: {
              top10HolderPct: 31
            }
          };
        }
      }
    ];

    const enricher = new CandidateEnricher({
      logger: createTestLogger(),
      steps
    });

    const out = await enricher.enrich({ candidate: makeCandidate() });
    expect(out.candidate.firstBuyerCount).toBeUndefined();
    expect(out.candidate.top10HolderPct).toBe(31);
    expect(out.trace.steps[0]?.timedOut).toBe(true);
  });

  it("merges patches conservatively on field conflicts", async () => {
    const enricher = new CandidateEnricher({
      logger: createTestLogger(),
      steps: [
        {
          stepId: "conflict",
          timeoutMs: 50,
          async run() {
            return {
              patch: {
                initialLiquiditySol: 99
              }
            };
          }
        }
      ]
    });

    const out = await enricher.enrich({
      candidate: makeCandidate({
        initialLiquiditySol: 10
      })
    });

    expect(out.candidate.initialLiquiditySol).toBe(10);
    expect(out.trace.warnings.map((item) => item.code)).toContain("initialLiquiditySol_conflict");
  });

  it("uses rawEventRef-based fallback context for replay compatibility", async () => {
    let observedRawLogs: string[] | undefined;
    const enricher = new CandidateEnricher({
      logger: createTestLogger(),
      steps: [
        createLiquidityEnrichmentStep({
          getNormalizedLaunchLiquiditySnapshot: async (input) => {
            observedRawLogs = input.rawLogs;
            return {
              mint: input.mint,
              sourceId: input.sourceId,
              sourceProgram: input.sourceProgram,
              launchMechanism: "bonding_curve",
              poolMechanism: "bonding_curve_pool",
              normalizedLiquiditySol: 21.5,
              liquiditySignalKind: "declared",
              signalAgreement: "single_signal",
              confidence: "medium",
              metadata: {
                source: "source_logs",
                status: "partial",
                cached: false,
                complete: false,
                observedAt: Date.now(),
                warnings: []
              }
            };
          }
        })
      ]
    });

    const out = await enricher.enrich({
      candidate: makeCandidate({
        initialLiquiditySol: undefined
      })
    });

    expect(out.candidate.initialLiquiditySol).toBe(21.5);
    expect(observedRawLogs?.length).toBeGreaterThan(0);
  });
});

describe("enrichment steps", () => {
  it("liquidity enrichment consumes reader snapshot output", async () => {
    const step = createLiquidityEnrichmentStep({
      getNormalizedLaunchLiquiditySnapshot: async () => ({
        mint: "mint",
        sourceId: "pump_style_v1",
        sourceProgram: "11111111111111111111111111111111",
        launchMechanism: "bonding_curve",
        poolMechanism: "bonding_curve_pool",
        normalizedLiquiditySol: 8.5,
        liquiditySignalKind: "combined",
        signalAgreement: "aligned",
        confidence: "high",
        metadata: {
          source: "chain",
          status: "complete",
          cached: false,
          complete: true,
          observedAt: Date.now(),
          warnings: []
        }
      })
    });

    const result = await step.run({
      candidate: makeCandidate({
        initialLiquiditySol: undefined,
        tags: ["source:pump_style_v1"]
      }),
      rawEvent: {
        programId: "11111111111111111111111111111111",
        signature: "sig",
        slot: 1,
        err: null,
        logs: ["Program log: liquidity hints"],
        receivedAt: Date.now(),
        rawEventRef: {
          source: "test.logs",
          raw: "{}"
        }
      }
    });

    expect(result.patch?.initialLiquiditySol).toBe(8.5);
    expect(result.metadata?.liquiditySource).toBe("chain");
    expect(result.metadata?.liquiditySignalKind).toBe("combined");
    expect(result.metadata?.liquidityConfidence).toBe("high");
  });

  it("first buyer enrichment warns on missing data instead of fabricating value", async () => {
    expect(extractFirstBuyerCountFromLogs(["Program log: unrelated=1"])).toBeUndefined();

    const step = createFirstBuyerEnrichmentStep();
    const result = await step.run({
      candidate: makeCandidate({
        firstBuyerCount: undefined
      }),
      rawEvent: {
        programId: "11111111111111111111111111111111",
        signature: "sig",
        slot: 1,
        err: null,
        logs: ["Program log: no buyer count here"],
        receivedAt: Date.now(),
        rawEventRef: {
          source: "test.logs",
          raw: "{}"
        }
      }
    });

    expect(result.patch?.firstBuyerCount).toBeUndefined();
    expect(result.warnings?.map((item) => item.code)).toContain("first_buyers_unavailable");
  });

  it("creator lookup handles missing creator gracefully", async () => {
    const creatorStep = createCreatorStatsEnrichmentStep({
      get: async () => undefined
    });

    const result = await creatorStep.run({
      candidate: makeCandidate({
        creator: "unknown"
      })
    });

    expect(result.skippedReason).toBe("missing_creator");
    expect(result.warnings?.map((item) => item.code)).toContain("creator_missing");
  });

  it("top holder enrichment patches percentage from reader", async () => {
    const step = createTopHolderEnrichmentStep({
      getHolderDistributionSnapshot: async () => ({
        mint: "mint",
        top10HolderPct: 48.25,
        observedLargestAccounts: 10,
        metadata: {
          source: "chain",
          status: "complete",
          cached: false,
          complete: true,
          observedAt: Date.now(),
          warnings: []
        }
      })
    });

    const result = await step.run({
      candidate: makeCandidate({
        top10HolderPct: undefined
      })
    });

    expect(result.patch?.top10HolderPct).toBe(48.25);
  });

  it("first buyer enrichment can fallback to chain reader when logs are insufficient", async () => {
    const step = createFirstBuyerEnrichmentStep({
      getEarlyBuyerSnapshot: async () => ({
        mint: makeCandidate().mint,
        firstBuyerCount: 27,
        boundedWindowScanned: 8,
        parsedTransactions: 8,
        metadata: {
          source: "chain",
          status: "bounded",
          cached: false,
          complete: false,
          observedAt: Date.now(),
          warnings: []
        }
      })
    });

    const result = await step.run({
      candidate: makeCandidate({
        firstBuyerCount: undefined
      }),
      rawEvent: {
        programId: "11111111111111111111111111111111",
        signature: "sig",
        slot: 1,
        err: null,
        logs: ["Program log: no first buyers key"],
        receivedAt: Date.now(),
        rawEventRef: {
          source: "test.logs",
          raw: "{}"
        }
      }
    });

    expect(result.patch?.firstBuyerCount).toBe(27);
    expect(result.metadata?.firstBuyerSource).toBe("chain");
  });
});
