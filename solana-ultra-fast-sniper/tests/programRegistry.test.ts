import { describe, expect, it } from "vitest";
import type { LaunchSourceAdapter, ParsedAdapterResult } from "../src/blockchain/adapterTypes.js";
import type { AppConfig } from "../src/config/schema.js";
import {
  LaunchSourceRegistry,
  buildLaunchSourceRegistry
} from "../src/blockchain/programRegistry.js";

function makeAdapter(input: {
  sourceId: string;
  programIds: string[];
  matcher?: (logs: string[]) => boolean;
  parser?: () => Promise<ParsedAdapterResult | null>;
}): LaunchSourceAdapter {
  return {
    sourceId: input.sourceId,
    programIds: input.programIds,
    match: (logs) => input.matcher?.(logs) ?? true,
    parseCandidate: async () => input.parser?.() ?? null
  };
}

function baseConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  return {
    rpcHttpUrl: "https://api.mainnet-beta.solana.com",
    rpcWsUrl: "wss://api.mainnet-beta.solana.com",
    jupiterBaseUrl: "https://quote-api.jup.ag",
    privateKeyBase58: undefined,
    telegramBotToken: undefined,
    telegramAllowedChatIds: [],
    paperTrade: true,
    enableLiveTrading: false,
    liveTradingConfirmation: undefined,
    enableReplayMode: false,
    recordEvents: false,
    buySizeUsd: 2,
    buySizeSol: undefined,
    maxOpenPositions: 5,
    maxDailyLossUsd: 25,
    maxPerTradeLossUsd: 5,
    hardMinLiquiditySol: 15,
    hardMaxDevAllocationPct: 20,
    hardMaxTop10Pct: 70,
    hardMinFirstBuyers: 15,
    defaultSlippageBps: 150,
    maxSlippageBps: 400,
    minViableTradeUsd: 0.5,
    maxPriceImpactBps: 500,
    takeProfitPct: 25,
    stopLossPct: 15,
    timeoutExitSeconds: 900,
    enableTrailingExit: true,
    trailingExitPct: 10,
    minQuoteOutAmount: 1,
    maxExecutionRetries: 2,
    executionCooldownAfterFailures: 3,
    defaultPriorityFeeMicroLamports: 0,
    storageBackend: "jsonl",
    storagePath: "./data/sniper.db",
    jsonlDir: "./data/jsonl",
    replayFile: "./data/replay/events.jsonl",
    replaySpeed: 20,
    watchedPrograms: [],
    solPriceFallbackUsd: 150,
    ...overrides
  };
}

describe("LaunchSourceRegistry", () => {
  it("returns unique watched program ids across adapters", () => {
    const registry = new LaunchSourceRegistry([
      makeAdapter({
        sourceId: "a",
        programIds: ["11111111111111111111111111111111", "BPFLoader1111111111111111111111111111111111"]
      }),
      makeAdapter({
        sourceId: "b",
        programIds: ["BPFLoader1111111111111111111111111111111111"]
      })
    ]);

    const watched = registry.getWatchedProgramIds().sort();

    expect(watched).toEqual(
      [
        "11111111111111111111111111111111",
        "BPFLoader1111111111111111111111111111111111"
      ].sort()
    );
  });

  it("resolves matching adapters for a specific program in deterministic order", () => {
    const registry = new LaunchSourceRegistry([
      makeAdapter({
        sourceId: "first",
        programIds: ["11111111111111111111111111111111"],
        matcher: (logs) => logs.includes("A")
      }),
      makeAdapter({
        sourceId: "second",
        programIds: ["11111111111111111111111111111111"],
        matcher: (logs) => logs.includes("A")
      }),
      makeAdapter({
        sourceId: "other_program",
        programIds: ["BPFLoader1111111111111111111111111111111111"],
        matcher: () => true
      })
    ]);

    const resolution = registry.resolveMatchingAdapters(["A"], {
      programId: "11111111111111111111111111111111",
      signature: "sig",
      slot: 1,
      err: null,
      receivedAt: Date.now()
    });

    expect(resolution.matchFailures).toHaveLength(0);
    expect(resolution.matchedAdapters.map((adapter) => adapter.sourceId)).toEqual([
      "first",
      "second"
    ]);
  });

  it("registers and resolves pump-style adapter from config", () => {
    const registry = buildLaunchSourceRegistry(
      baseConfig({
        watchedPrograms: ["pump_style_v1@11111111111111111111111111111111"]
      })
    );

    expect(registry.listAdapters().map((adapter) => adapter.sourceId)).toEqual(["pump_style_v1"]);

    const resolution = registry.resolveMatchingAdapters(
      [
        "Program log: Instruction: Create",
        "Program log: pump launch detected",
        "Program log: mint=So11111111111111111111111111111111111111112"
      ],
      {
        programId: "11111111111111111111111111111111",
        signature: "sig",
        slot: 10,
        err: null,
        receivedAt: Date.now()
      }
    );

    expect(resolution.matchedAdapters.map((adapter) => adapter.sourceId)).toEqual([
      "pump_style_v1"
    ]);
  });
});
