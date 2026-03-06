import type { Context, Telegraf } from "telegraf";
import type { Logger } from "pino";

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
    await ctx.reply(await handlers.status());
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
}
