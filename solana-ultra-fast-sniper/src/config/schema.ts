import { z } from "zod";
import { ConfigError } from "../core/errors.js";

function parseBoolean(value: string | undefined, defaultValue: boolean): boolean {
  if (value === undefined || value === "") {
    return defaultValue;
  }

  const normalized = value.trim().toLowerCase();
  if (["1", "true", "yes", "on"].includes(normalized)) {
    return true;
  }
  if (["0", "false", "no", "off"].includes(normalized)) {
    return false;
  }

  throw new ConfigError(`Invalid boolean value: ${value}`);
}

function parseNumber(value: string | undefined, defaultValue: number): number {
  if (value === undefined || value === "") {
    return defaultValue;
  }

  const parsed = Number(value);
  if (Number.isNaN(parsed) || !Number.isFinite(parsed)) {
    throw new ConfigError(`Invalid number value: ${value}`);
  }
  return parsed;
}

function parseInteger(value: string | undefined, defaultValue: number): number {
  const parsed = parseNumber(value, defaultValue);
  if (!Number.isInteger(parsed)) {
    throw new ConfigError(`Invalid integer value: ${value}`);
  }
  return parsed;
}

function parseStringArray(value: string | undefined): string[] {
  if (!value) {
    return [];
  }
  return value
    .split(",")
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
}

function parseChatIds(value: string | undefined): number[] {
  return parseStringArray(value).map((id) => {
    const num = Number(id);
    if (!Number.isInteger(num)) {
      throw new ConfigError(`Invalid TELEGRAM_ALLOWED_CHAT_IDS item: ${id}`);
    }
    return num;
  });
}

const preSchema = z.object({
  RPC_HTTP_URL: z.string().url(),
  RPC_WS_URL: z.string().url(),
  JUPITER_BASE_URL: z.string().url(),
  PRIVATE_KEY_BASE58: z.string().optional(),
  TELEGRAM_BOT_TOKEN: z.string().optional(),
  TELEGRAM_ALLOWED_CHAT_IDS: z.string().optional(),
  PAPER_TRADE: z.string().optional(),
  ENABLE_LIVE_TRADING: z.string().optional(),
  LIVE_TRADING_CONFIRMATION: z.string().optional(),
  ENABLE_REPLAY_MODE: z.string().optional(),
  RECORD_EVENTS: z.string().optional(),
  BUY_SIZE_USD: z.string().optional(),
  BUY_SIZE_SOL: z.string().optional(),
  MAX_OPEN_POSITIONS: z.string().optional(),
  MAX_DAILY_LOSS_USD: z.string().optional(),
  MAX_PER_TRADE_LOSS_USD: z.string().optional(),
  HARD_MIN_LIQUIDITY_SOL: z.string().optional(),
  HARD_MAX_DEV_ALLOCATION_PCT: z.string().optional(),
  HARD_MAX_TOP10_PCT: z.string().optional(),
  HARD_MIN_FIRST_BUYERS: z.string().optional(),
  DEFAULT_SLIPPAGE_BPS: z.string().optional(),
  MAX_SLIPPAGE_BPS: z.string().optional(),
  MIN_VIABLE_TRADE_USD: z.string().optional(),
  MAX_PRICE_IMPACT_BPS: z.string().optional(),
  TAKE_PROFIT_PCT: z.string().optional(),
  STOP_LOSS_PCT: z.string().optional(),
  TIMEOUT_EXIT_SECONDS: z.string().optional(),
  ENABLE_TRAILING_EXIT: z.string().optional(),
  TRAILING_EXIT_PCT: z.string().optional(),
  MIN_QUOTE_OUT_AMOUNT: z.string().optional(),
  MAX_EXECUTION_RETRIES: z.string().optional(),
  EXECUTION_COOLDOWN_AFTER_FAILURES: z.string().optional(),
  DEFAULT_PRIORITY_FEE_MICRO_LAMPORTS: z.string().optional(),
  STORAGE_BACKEND: z.string().optional(),
  STORAGE_PATH: z.string().optional(),
  JSONL_DIR: z.string().optional(),
  REPLAY_FILE: z.string().optional(),
  REPLAY_SPEED: z.string().optional(),
  WATCHED_PROGRAMS: z.string().optional(),
  SOL_PRICE_FALLBACK_USD: z.string().optional()
});

const appConfigSchema = z.object({
  rpcHttpUrl: z.string().url(),
  rpcWsUrl: z.string().url(),
  jupiterBaseUrl: z.string().url(),
  privateKeyBase58: z.string().optional(),
  telegramBotToken: z.string().optional(),
  telegramAllowedChatIds: z.array(z.number().int()),
  paperTrade: z.boolean(),
  enableLiveTrading: z.boolean(),
  liveTradingConfirmation: z.string().optional(),
  enableReplayMode: z.boolean(),
  recordEvents: z.boolean(),
  buySizeUsd: z.number().positive(),
  buySizeSol: z.number().positive().optional(),
  maxOpenPositions: z.number().int().positive(),
  maxDailyLossUsd: z.number().positive(),
  maxPerTradeLossUsd: z.number().positive(),
  hardMinLiquiditySol: z.number().nonnegative(),
  hardMaxDevAllocationPct: z.number().min(0).max(100),
  hardMaxTop10Pct: z.number().min(0).max(100),
  hardMinFirstBuyers: z.number().int().nonnegative(),
  defaultSlippageBps: z.number().int().positive(),
  maxSlippageBps: z.number().int().positive(),
  minViableTradeUsd: z.number().positive(),
  maxPriceImpactBps: z.number().int().positive(),
  takeProfitPct: z.number().positive(),
  stopLossPct: z.number().positive(),
  timeoutExitSeconds: z.number().int().positive(),
  enableTrailingExit: z.boolean(),
  trailingExitPct: z.number().positive(),
  minQuoteOutAmount: z.number().int().positive(),
  maxExecutionRetries: z.number().int().min(0).max(5),
  executionCooldownAfterFailures: z.number().int().min(0),
  defaultPriorityFeeMicroLamports: z.number().int().min(0),
  storageBackend: z.enum(["sqlite", "jsonl"]),
  storagePath: z.string().min(1),
  jsonlDir: z.string().min(1),
  replayFile: z.string().min(1),
  replaySpeed: z.number().positive(),
  watchedPrograms: z.array(z.string()),
  solPriceFallbackUsd: z.number().positive()
});

export type AppConfig = z.infer<typeof appConfigSchema>;

export function buildConfig(rawEnv: NodeJS.ProcessEnv): AppConfig {
  const parsedPre = preSchema.safeParse(rawEnv);
  if (!parsedPre.success) {
    throw new ConfigError(parsedPre.error.message);
  }

  const env = parsedPre.data;

  const buySizeSolRaw = env.BUY_SIZE_SOL?.trim();

  const config = {
    rpcHttpUrl: env.RPC_HTTP_URL,
    rpcWsUrl: env.RPC_WS_URL,
    jupiterBaseUrl: env.JUPITER_BASE_URL,
    privateKeyBase58: env.PRIVATE_KEY_BASE58?.trim() || undefined,
    telegramBotToken: env.TELEGRAM_BOT_TOKEN?.trim() || undefined,
    telegramAllowedChatIds: parseChatIds(env.TELEGRAM_ALLOWED_CHAT_IDS),
    paperTrade: parseBoolean(env.PAPER_TRADE, true),
    enableLiveTrading: parseBoolean(env.ENABLE_LIVE_TRADING, false),
    liveTradingConfirmation: env.LIVE_TRADING_CONFIRMATION?.trim() || undefined,
    enableReplayMode: parseBoolean(env.ENABLE_REPLAY_MODE, false),
    recordEvents: parseBoolean(env.RECORD_EVENTS, false),
    buySizeUsd: parseNumber(env.BUY_SIZE_USD, 2),
    buySizeSol: buySizeSolRaw ? parseNumber(buySizeSolRaw, 0) : undefined,
    maxOpenPositions: parseInteger(env.MAX_OPEN_POSITIONS, 5),
    maxDailyLossUsd: parseNumber(env.MAX_DAILY_LOSS_USD, 25),
    maxPerTradeLossUsd: parseNumber(env.MAX_PER_TRADE_LOSS_USD, 5),
    hardMinLiquiditySol: parseNumber(env.HARD_MIN_LIQUIDITY_SOL, 15),
    hardMaxDevAllocationPct: parseNumber(env.HARD_MAX_DEV_ALLOCATION_PCT, 20),
    hardMaxTop10Pct: parseNumber(env.HARD_MAX_TOP10_PCT, 70),
    hardMinFirstBuyers: parseInteger(env.HARD_MIN_FIRST_BUYERS, 15),
    defaultSlippageBps: parseInteger(env.DEFAULT_SLIPPAGE_BPS, 150),
    maxSlippageBps: parseInteger(env.MAX_SLIPPAGE_BPS, 400),
    minViableTradeUsd: parseNumber(env.MIN_VIABLE_TRADE_USD, 0.5),
    maxPriceImpactBps: parseInteger(env.MAX_PRICE_IMPACT_BPS, 500),
    takeProfitPct: parseNumber(env.TAKE_PROFIT_PCT, 25),
    stopLossPct: parseNumber(env.STOP_LOSS_PCT, 15),
    timeoutExitSeconds: parseInteger(env.TIMEOUT_EXIT_SECONDS, 900),
    enableTrailingExit: parseBoolean(env.ENABLE_TRAILING_EXIT, true),
    trailingExitPct: parseNumber(env.TRAILING_EXIT_PCT, 10),
    minQuoteOutAmount: parseInteger(env.MIN_QUOTE_OUT_AMOUNT, 1),
    maxExecutionRetries: parseInteger(env.MAX_EXECUTION_RETRIES, 2),
    executionCooldownAfterFailures: parseInteger(env.EXECUTION_COOLDOWN_AFTER_FAILURES, 3),
    defaultPriorityFeeMicroLamports: parseInteger(env.DEFAULT_PRIORITY_FEE_MICRO_LAMPORTS, 0),
    storageBackend: env.STORAGE_BACKEND === "sqlite" ? "sqlite" : "jsonl",
    storagePath: env.STORAGE_PATH ?? "./data/sniper.db",
    jsonlDir: env.JSONL_DIR ?? "./data/jsonl",
    replayFile: env.REPLAY_FILE ?? "./data/replay/events.jsonl",
    replaySpeed: parseNumber(env.REPLAY_SPEED, 20),
    watchedPrograms: parseStringArray(env.WATCHED_PROGRAMS),
    solPriceFallbackUsd: parseNumber(env.SOL_PRICE_FALLBACK_USD, 150)
  };

  const validated = appConfigSchema.parse(config);

  if (!validated.paperTrade && !validated.enableLiveTrading) {
    throw new ConfigError("At least one mode must be enabled: PAPER_TRADE=true or ENABLE_LIVE_TRADING=true");
  }

  if (validated.enableLiveTrading) {
    if (validated.liveTradingConfirmation !== "YES_I_ACCEPT_RISK") {
      throw new ConfigError(
        "ENABLE_LIVE_TRADING=true requires LIVE_TRADING_CONFIRMATION=YES_I_ACCEPT_RISK"
      );
    }
    if (!validated.privateKeyBase58) {
      throw new ConfigError("ENABLE_LIVE_TRADING=true requires PRIVATE_KEY_BASE58");
    }
  }

  if (validated.defaultSlippageBps > validated.maxSlippageBps) {
    throw new ConfigError("DEFAULT_SLIPPAGE_BPS cannot exceed MAX_SLIPPAGE_BPS");
  }

  return validated;
}
