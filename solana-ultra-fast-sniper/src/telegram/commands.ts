import type { Context, Telegraf } from "telegraf";
import type { Logger } from "pino";
import type { DecisionSummaryExportQuery } from "../app/decisionReporting.js";

export interface TelegramControlHandlers {
  status(): Promise<string>;
  mode(): Promise<string>;
  paperOn(): Promise<string>;
  paperOff(): Promise<string>;
  liveOn(): Promise<string>;
  liveOff(): Promise<string>;
  positions(): Promise<string>;
  pnl(): Promise<string>;
  lastCandidates(): Promise<string>;
  health(): Promise<string>;
  configSafe(): Promise<string>;
  decisionAnalytics(query?: DecisionSummaryExportQuery): Promise<string>;
  decisionExport(query?: DecisionSummaryExportQuery): Promise<string>;
}

const ACTION_VALUES = ["rejected_hard", "rejected_risk", "executed", "execution_failed"] as const;
const GATING_KIND_VALUES = ["clear", "caution_only", "hard_block"] as const;
const BLOCK_STAGE_VALUES = ["none", "hard_filter", "risk"] as const;

interface QueryParseResult {
  query: DecisionSummaryExportQuery;
  errors: string[];
}

const DECISION_COMMAND_HELP_LINES = [
  "Decision commands:",
  "/decision_analytics",
  "/decision_analytics action=rejected_risk",
  "/decision_export limit=10",
  "/decision_export action=executed,rejected_risk block=risk"
] as const;

export function buildDecisionCommandsHelpText(): string {
  return DECISION_COMMAND_HELP_LINES.join("\n");
}

function isAuthorized(ctx: Context, allowedChatIds: Set<number>): boolean {
  const chatId = ctx.chat?.id;
  if (!chatId) {
    return false;
  }
  return allowedChatIds.has(chatId);
}

function unauthorizedReply(ctx: Context): Promise<unknown> {
  return ctx.reply("Unauthorized");
}

function getMessageText(ctx: Context): string | undefined {
  const message = ctx.message;
  if (!message || !("text" in message)) {
    return undefined;
  }
  return message.text;
}

function splitArgs(messageText: string | undefined): string[] {
  if (!messageText) {
    return [];
  }
  const parts = messageText.trim().split(/\s+/).filter((item) => item.length > 0);
  if (parts.length <= 1) {
    return [];
  }
  return parts.slice(1);
}

function parseList<T extends string>(
  value: string,
  allowed: readonly T[],
  field: string,
  errors: string[]
): T | T[] | undefined {
  const items = value
    .split(",")
    .map((item) => item.trim())
    .filter((item): item is T => item.length > 0);

  if (items.length === 0) {
    errors.push(`Invalid ${field}: expected non-empty value`);
    return undefined;
  }

  for (const item of items) {
    if (!(allowed as readonly string[]).includes(item)) {
      errors.push(`Invalid ${field}: ${item}`);
      return undefined;
    }
  }

  return items.length === 1 ? items[0] : items;
}

function parseMint(value: string): string | string[] | undefined {
  const items = value
    .split(",")
    .map((item) => item.trim())
    .filter((item) => item.length > 0);

  if (items.length === 0) {
    return undefined;
  }
  return items.length === 1 ? items[0] : items;
}

export function parseDecisionSummaryExportQuery(messageText: string | undefined): QueryParseResult {
  const args = splitArgs(messageText);
  const query: DecisionSummaryExportQuery = {};
  const errors: string[] = [];

  for (const arg of args) {
    const separator = arg.indexOf("=");
    if (separator <= 0 || separator === arg.length - 1) {
      errors.push(`Invalid filter token: ${arg}`);
      continue;
    }

    const key = arg.slice(0, separator).trim();
    const rawValue = arg.slice(separator + 1).trim();
    if (!key || !rawValue) {
      errors.push(`Invalid filter token: ${arg}`);
      continue;
    }

    switch (key) {
      case "action": {
        const parsed = parseList(rawValue, ACTION_VALUES, "action", errors);
        if (parsed !== undefined) {
          query.action = parsed;
        }
        break;
      }
      case "gating":
      case "gatingOutcomeKind": {
        const parsed = parseList(rawValue, GATING_KIND_VALUES, "gating", errors);
        if (parsed !== undefined) {
          query.gatingOutcomeKind = parsed;
        }
        break;
      }
      case "block":
      case "blockStage": {
        const parsed = parseList(rawValue, BLOCK_STAGE_VALUES, "blockStage", errors);
        if (parsed !== undefined) {
          query.blockStage = parsed;
        }
        break;
      }
      case "mint": {
        const parsed = parseMint(rawValue);
        if (parsed === undefined) {
          errors.push("Invalid mint filter");
        } else {
          query.mint = parsed;
        }
        break;
      }
      case "limit": {
        const parsed = Number(rawValue);
        if (!Number.isInteger(parsed) || parsed <= 0) {
          errors.push(`Invalid limit: ${rawValue}`);
        } else {
          query.limit = parsed;
        }
        break;
      }
      case "from": {
        const parsed = Number(rawValue);
        if (!Number.isFinite(parsed)) {
          errors.push(`Invalid from timestamp: ${rawValue}`);
        } else {
          query.decidedAtFrom = parsed;
        }
        break;
      }
      case "to": {
        const parsed = Number(rawValue);
        if (!Number.isFinite(parsed)) {
          errors.push(`Invalid to timestamp: ${rawValue}`);
        } else {
          query.decidedAtTo = parsed;
        }
        break;
      }
      default:
        errors.push(`Unknown filter key: ${key}`);
    }
  }

  return {
    query,
    errors
  };
}

function buildFilterError(commandName: "decision_analytics" | "decision_export", errors: string[]): string {
  const usage = `Usage: /${commandName} action=<...> block=<none|hard_filter|risk> gating=<clear|caution_only|hard_block> mint=<mint[,mint]> limit=<n> from=<ms> to=<ms>`;
  return [`Invalid filters: ${errors.join("; ")}`, usage].join("\n");
}

export async function buildDecisionCommandReply(
  commandName: "decision_analytics" | "decision_export",
  messageText: string | undefined,
  resolver: (query: DecisionSummaryExportQuery) => Promise<string>
): Promise<string> {
  const parsed = parseDecisionSummaryExportQuery(messageText);
  if (parsed.errors.length > 0) {
    return buildFilterError(commandName, parsed.errors);
  }
  return resolver(parsed.query);
}

export function registerCommands(
  bot: Telegraf,
  handlers: TelegramControlHandlers,
  allowedChatIds: number[],
  logger: Logger
): void {
  const allowedSet = new Set(allowedChatIds);

  bot.use(async (ctx, next) => {
    if (!isAuthorized(ctx, allowedSet)) {
      logger.warn({ chatId: ctx.chat?.id }, "Unauthorized Telegram request");
      await unauthorizedReply(ctx);
      return;
    }
    await next();
  });

  bot.start(async (ctx) => {
    const status = await handlers.status();
    await ctx.reply([status, buildDecisionCommandsHelpText()].join("\n\n"));
  });

  bot.command("help", async (ctx) => {
    await ctx.reply(buildDecisionCommandsHelpText());
  });

  bot.command("status", async (ctx) => {
    await ctx.reply(await handlers.status());
  });

  bot.command("mode", async (ctx) => {
    await ctx.reply(await handlers.mode());
  });

  bot.command("paper_on", async (ctx) => {
    await ctx.reply(await handlers.paperOn());
  });

  bot.command("paper_off", async (ctx) => {
    await ctx.reply(await handlers.paperOff());
  });

  bot.command("live_on", async (ctx) => {
    await ctx.reply(await handlers.liveOn());
  });

  bot.command("live_off", async (ctx) => {
    await ctx.reply(await handlers.liveOff());
  });

  bot.command("positions", async (ctx) => {
    await ctx.reply(await handlers.positions());
  });

  bot.command("pnl", async (ctx) => {
    await ctx.reply(await handlers.pnl());
  });

  bot.command("last_candidates", async (ctx) => {
    await ctx.reply(await handlers.lastCandidates());
  });

  bot.command("health", async (ctx) => {
    await ctx.reply(await handlers.health());
  });

  bot.command("config_safe", async (ctx) => {
    await ctx.reply(await handlers.configSafe());
  });

  bot.command("decision_analytics", async (ctx) => {
    const reply = await buildDecisionCommandReply(
      "decision_analytics",
      getMessageText(ctx),
      async (query) => handlers.decisionAnalytics(query)
    );
    await ctx.reply(reply);
  });

  bot.command("decision_export", async (ctx) => {
    const reply = await buildDecisionCommandReply(
      "decision_export",
      getMessageText(ctx),
      async (query) => handlers.decisionExport(query)
    );
    await ctx.reply(reply);
  });
}
