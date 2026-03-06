import { describe, expect, it } from "vitest";
import pino from "pino";
import { formatDecisionHistorySummaryRows, summarizeDecisionHistory } from "../src/app/decisionReporting.js";
import type { CandidateDecisionRecord, CandidateToken, HardFilterResult } from "../src/core/types.js";
import {
  buildDecisionCommandsHelpText,
  buildDecisionCommandReply,
  parseDecisionSummaryExportQuery,
  registerCommands,
  type TelegramControlHandlers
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

type Middleware = (ctx: FakeTelegramContext, next: () => Promise<void>) => Promise<void>;
type CommandHandler = (ctx: FakeTelegramContext) => Promise<void>;

interface FakeTelegramContext {
  chat?: { id: number } | undefined;
  message?: { text: string } | undefined;
  reply(text: string): Promise<unknown>;
}

class FakeTelegramBot {
  private middleware: Middleware | undefined;
  private startHandler: CommandHandler | undefined;
  private readonly commandHandlers = new Map<string, CommandHandler>();

  use(handler: Middleware): void {
    this.middleware = handler;
  }

  start(handler: CommandHandler): void {
    this.startHandler = handler;
  }

  command(name: string, handler: CommandHandler): void {
    this.commandHandlers.set(name, handler);
  }

  hasCommand(name: string): boolean {
    return this.commandHandlers.has(name);
  }

  async dispatchCommand(input: {
    text: string;
    chatId: number;
  }): Promise<string[]> {
    const replies: string[] = [];
    const ctx: FakeTelegramContext = {
      chat: {
        id: input.chatId
      },
      message: {
        text: input.text
      },
      async reply(text: string): Promise<unknown> {
        replies.push(text);
        return true;
      }
    };

    const commandToken = input.text.trim().split(/\s+/)[0] ?? "";
    const commandName = commandToken.startsWith("/") ? commandToken.slice(1) : commandToken;
    const commandHandler =
      commandName === "start"
        ? this.startHandler
        : this.commandHandlers.get(commandName);

    if (!commandHandler) {
      throw new Error(`Command not registered: ${commandName}`);
    }

    const runHandler = async (): Promise<void> => {
      await commandHandler(ctx);
    };

    if (this.middleware) {
      await this.middleware(ctx, runHandler);
    } else {
      await runHandler();
    }

    return replies;
  }
}

function createTelegramHandlers(overrides: Partial<TelegramControlHandlers> = {}): TelegramControlHandlers {
  return {
    status: async () => "status",
    mode: async () => "mode",
    paperOn: async () => "paper_on",
    paperOff: async () => "paper_off",
    liveOn: async () => "live_on",
    liveOff: async () => "live_off",
    positions: async () => "positions",
    pnl: async () => "pnl",
    lastCandidates: async () => "last_candidates",
    health: async () => "health",
    configSafe: async () => "config_safe",
    decisionAnalytics: async () => "decision_analytics: empty",
    decisionExport: async () => "No candidate decisions yet",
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

describe("telegram decision command registration flow", () => {
  it("registers new decision commands during setup", () => {
    const bot = new FakeTelegramBot();
    registerCommands(
      bot as unknown as Parameters<typeof registerCommands>[0],
      createTelegramHandlers(),
      [42],
      pino({ level: "silent" })
    );

    expect(bot.hasCommand("decision_analytics")).toBe(true);
    expect(bot.hasCommand("decision_export")).toBe(true);
    expect(bot.hasCommand("help")).toBe(true);
  });

  it("exposes decision command docs in /start output", async () => {
    const bot = new FakeTelegramBot();
    registerCommands(
      bot as unknown as Parameters<typeof registerCommands>[0],
      createTelegramHandlers({
        status: async () => "status=ok"
      }),
      [42],
      pino({ level: "silent" })
    );

    const replies = await bot.dispatchCommand({
      text: "/start",
      chatId: 42
    });

    expect(replies).toHaveLength(1);
    expect(replies[0]).toContain("status=ok");
    expect(replies[0]).toContain("/decision_analytics");
    expect(replies[0]).toContain("/decision_analytics action=rejected_risk");
    expect(replies[0]).toContain("/decision_export limit=10");
    expect(replies[0]).toContain("/decision_export action=executed,rejected_risk block=risk");
  });

  it("returns compact decision command docs via /help", async () => {
    const bot = new FakeTelegramBot();
    registerCommands(
      bot as unknown as Parameters<typeof registerCommands>[0],
      createTelegramHandlers(),
      [42],
      pino({ level: "silent" })
    );

    const replies = await bot.dispatchCommand({
      text: "/help",
      chatId: 42
    });

    expect(replies).toHaveLength(1);
    expect(replies[0]).toBe(buildDecisionCommandsHelpText());
  });

  it("executes /decision_analytics using parsed filters and returns compact multiline text", async () => {
    let capturedQuery: unknown;
    const bot = new FakeTelegramBot();
    registerCommands(
      bot as unknown as Parameters<typeof registerCommands>[0],
      createTelegramHandlers({
        decisionAnalytics: async (query) => {
          capturedQuery = query;
          return "total=1\nactions: executed=1 execution_failed=0 rejected_hard=0 rejected_risk=0";
        }
      }),
      [42],
      pino({ level: "silent" })
    );

    const replies = await bot.dispatchCommand({
      text: "/decision_analytics action=rejected_risk",
      chatId: 42
    });

    expect(capturedQuery).toEqual({
      action: "rejected_risk"
    });
    expect(replies).toHaveLength(1);
    expect(replies[0]).toContain("total=1");
    expect(replies[0]).toContain("\n");
  });

  it("executes /decision_export with limit filter and keeps output safe", async () => {
    let capturedQuery: unknown;
    const bot = new FakeTelegramBot();
    registerCommands(
      bot as unknown as Parameters<typeof registerCommands>[0],
      createTelegramHandlers({
        decisionExport: async (query) => {
          capturedQuery = query;
          return "cand_1 action=executed score=65.00 liq_delta=1.50 hard_flags=- risk_flags=- gate=clear/none reason=n/a mint=Mint111";
        }
      }),
      [42],
      pino({ level: "silent" })
    );

    const replies = await bot.dispatchCommand({
      text: "/decision_export limit=10",
      chatId: 42
    });

    expect(capturedQuery).toEqual({
      limit: 10
    });
    expect(replies).toHaveLength(1);
    expect(replies[0]).toContain("action=executed");
    expect(replies[0]).not.toContain("rawLogs");
  });
});
