import type { Logger } from "pino";
import { Telegraf } from "telegraf";
import { registerCommands, type TelegramControlHandlers } from "./commands.js";

export class TelegramBotService {
  private bot: Telegraf | undefined;

  constructor(
    private readonly token: string | undefined,
    private readonly allowedChatIds: number[],
    private readonly handlers: TelegramControlHandlers,
    private readonly logger: Logger
  ) {}

  async start(): Promise<void> {
    if (!this.token) {
      this.logger.info("TELEGRAM_BOT_TOKEN is not set. Telegram control plane disabled.");
      return;
    }

    this.bot = new Telegraf(this.token);
    registerCommands(this.bot, this.handlers, this.allowedChatIds, this.logger);
    await this.bot.launch();
    this.logger.info("Telegram bot started");
  }

  async stop(): Promise<void> {
    if (this.bot) {
      await this.bot.stop();
      this.bot = undefined;
    }
  }
}
