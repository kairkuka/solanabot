import type { Context, Telegraf } from "telegraf";
import type { Logger } from "pino";
import type { DecisionSummaryExportQuery } from "../app/decisionReporting.js";
import {
  buildDecisionFilterUsage,
  parseDecisionSummaryExportArgs
} from "./decisionQuery.js";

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

export function parseDecisionSummaryExportQuery(messageText: string | undefined): QueryParseResult {
  const args = splitArgs(messageText);
  return parseDecisionSummaryExportArgs(args);
}

function buildFilterError(commandName: "decision_analytics" | "decision_export", errors: string[]): string {
  const usage = buildDecisionFilterUsage(`/${commandName}`);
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
