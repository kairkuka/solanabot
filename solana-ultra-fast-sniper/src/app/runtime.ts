import type { Logger } from "pino";
import { config as loadDotenv } from "dotenv";
import { loadConfig } from "../config/env.js";
import type { AppConfig } from "../config/schema.js";
import { createLogger } from "../core/logger.js";
import type { HealthSnapshot, Position, TradeMode } from "../core/types.js";
import { createSolanaConnections } from "../blockchain/connection.js";
import { AccountReaders } from "../blockchain/accountReaders.js";
import { CandidateEnricher } from "../blockchain/enrichment.js";
import { buildDefaultEnrichmentSteps } from "../blockchain/enrichers/index.js";
import {
  buildFallbackParser,
  buildLaunchSourceRegistry
} from "../blockchain/programRegistry.js";
import { SubscriptionService } from "../blockchain/subscriptions.js";
import { RpcBroadcaster } from "../execution/broadcaster.js";
import { TradeExecutor } from "../execution/executor.js";
import { JupiterHttpAdapter } from "../execution/jupiterAdapter.js";
import { SolanaKeypairSigner } from "../execution/signer.js";
import { PositionMonitor, type ExitHandler, type PriceProvider } from "../portfolio/positionMonitor.js";
import { PositionStore } from "../portfolio/positionStore.js";
import { ReplayRecorder } from "../replay/recorder.js";
import { Replayer, type ReplayRunReport } from "../replay/replayer.js";
import { CandidatesRepo } from "../storage/repositories/candidatesRepo.js";
import { CreatorsRepo } from "../storage/repositories/creatorsRepo.js";
import { MetricsRepo } from "../storage/repositories/metricsRepo.js";
import { PositionsRepo } from "../storage/repositories/positionsRepo.js";
import { createStorageDriver } from "../storage/storage.js";
import { buildHealthSnapshot } from "../telemetry/health.js";
import { MetricsCollector } from "../telemetry/metrics.js";
import { TelegramBotService } from "../telegram/bot.js";
import type { TelegramControlHandlers } from "../telegram/commands.js";
import {
  aggregateDecisionSummaryAnalytics,
  filterDecisionHistorySummaries,
  formatDecisionSummaryAnalytics,
  formatDecisionHistorySummaryRows,
  summarizeDecisionHistory,
  type DecisionSummaryAnalytics,
  type DecisionSummaryExportQuery,
  type DecisionSummaryExportRow,
  type DecisionHistorySummaryRow
} from "./decisionReporting.js";
import { StrategyPipeline } from "./pipeline.js";
import { STATUS_OUTPUT_MINT } from "./pipeline.js";

class RuntimeModeController {
  private mode: TradeMode;

  constructor(private readonly config: AppConfig) {
    this.mode = config.paperTrade ? "paper" : "live";
  }

  getMode(): TradeMode {
    return this.mode;
  }

  paperOn(): string {
    this.mode = "paper";
    return "Mode switched to PAPER";
  }

  paperOff(): string {
    if (!this.config.enableLiveTrading) {
      return "Cannot disable paper mode: ENABLE_LIVE_TRADING=false";
    }
    this.mode = "live";
    return "Paper mode disabled. Mode switched to LIVE";
  }

  liveOn(): string {
    if (!this.config.enableLiveTrading) {
      return "Cannot switch to LIVE: ENABLE_LIVE_TRADING=false";
    }
    this.mode = "live";
    return "Mode switched to LIVE";
  }

  liveOff(): string {
    if (!this.config.paperTrade) {
      return "Cannot switch LIVE off: PAPER_TRADE=false in env";
    }
    this.mode = "paper";
    return "LIVE disabled. Mode switched to PAPER";
  }
}

class JupiterPriceProvider implements PriceProvider {
  constructor(private readonly adapter: JupiterHttpAdapter) {}

  async getTokenPriceUsd(mint: string): Promise<number | undefined> {
    try {
      const quote = await this.adapter.fetchQuote({
        inputMint: mint,
        outputMint: STATUS_OUTPUT_MINT,
        amountLamports: 1_000_000n,
        slippageBps: 300
      });

      return Number(quote.outAmountAtomic) / 1_000_000;
    } catch {
      return undefined;
    }
  }
}

export interface ReplayResult {
  replay: ReplayRunReport;
  counters: Record<string, number>;
}

export class AppRuntime {
  private readonly modeController: RuntimeModeController;
  private readonly storageDriver;
  private readonly candidatesRepo: CandidatesRepo;
  private readonly positionsRepo: PositionsRepo;
  private readonly creatorsRepo: CreatorsRepo;
  private readonly metricsRepo: MetricsRepo;
  private readonly metrics: MetricsCollector;
  private readonly connections;
  private readonly accountReaders: AccountReaders;
  private readonly jupiterAdapter: JupiterHttpAdapter;
  private readonly executor: TradeExecutor;
  private readonly positionStore: PositionStore;
  private readonly recorder: ReplayRecorder;
  private readonly enricher: CandidateEnricher;
  private readonly pipeline: StrategyPipeline;
  private readonly subscriptions: SubscriptionService;
  private readonly positionMonitor: PositionMonitor;
  private readonly telegram: TelegramBotService;
  private started = false;

  private constructor(public readonly config: AppConfig, private readonly logger: Logger) {
    this.modeController = new RuntimeModeController(config);

    this.storageDriver = createStorageDriver(config);
    this.candidatesRepo = new CandidatesRepo(this.storageDriver);
    this.positionsRepo = new PositionsRepo(this.storageDriver);
    this.creatorsRepo = new CreatorsRepo(this.storageDriver);
    this.metricsRepo = new MetricsRepo(this.storageDriver);
    this.metrics = new MetricsCollector(this.metricsRepo);

    this.connections = createSolanaConnections(config);
    this.accountReaders = new AccountReaders(this.connections.primary);
    this.jupiterAdapter = new JupiterHttpAdapter(config.jupiterBaseUrl);

    const signer = config.enableLiveTrading ? new SolanaKeypairSigner(config.privateKeyBase58) : undefined;
    const broadcaster = config.enableLiveTrading ? new RpcBroadcaster(this.connections.primary) : undefined;

    this.executor = new TradeExecutor(
      this.jupiterAdapter,
      this.logger,
      {
        minQuoteOutAmount: config.minQuoteOutAmount,
        priorityFeeMicroLamports: config.defaultPriorityFeeMicroLamports
      },
      signer,
      broadcaster
    );

    this.positionStore = new PositionStore(this.positionsRepo, {
      stopLossPct: config.stopLossPct,
      takeProfitPct: config.takeProfitPct,
      timeoutExitSeconds: config.timeoutExitSeconds,
      trailingEnabled: config.enableTrailingExit,
      trailingExitPct: config.trailingExitPct
    });

    this.recorder = new ReplayRecorder(config.recordEvents, this.candidatesRepo);
    this.enricher = new CandidateEnricher({
      logger,
      steps: buildDefaultEnrichmentSteps({
        accountReaders: this.accountReaders,
        creatorsRepo: this.creatorsRepo,
        jupiterAdapter: this.jupiterAdapter,
        config
      })
    });

    this.pipeline = new StrategyPipeline({
      config,
      logger,
      enricher: this.enricher,
      candidatesRepo: this.candidatesRepo,
      creatorsRepo: this.creatorsRepo,
      positionsRepo: this.positionsRepo,
      metricsRepo: this.metricsRepo,
      metrics: this.metrics,
      positionStore: this.positionStore,
      executor: this.executor,
      jupiterAdapter: this.jupiterAdapter,
      recorder: this.recorder,
      getMode: () => this.modeController.getMode(),
      minScoreToTrade: 60
    });

    const sourceRegistry = buildLaunchSourceRegistry(config);
    const fallbackParser = buildFallbackParser();
    this.subscriptions = new SubscriptionService(
      this.connections.primary,
      sourceRegistry,
      fallbackParser,
      async (candidate) => this.pipeline.ingest(candidate),
      this.logger
    );

    const priceProvider = new JupiterPriceProvider(this.jupiterAdapter);
    const exitHandler: ExitHandler = async (position, reason, priceUsd) => {
      const closeReason = reason ?? "unknown";
      await this.positionStore.close(position, closeReason, priceUsd, Date.now());
      await this.metrics.increment("positions_closed", 1);
    };

    this.positionMonitor = new PositionMonitor(
      this.positionStore,
      priceProvider,
      this.logger,
      2_500,
      exitHandler
    );

    this.telegram = new TelegramBotService(
      config.telegramBotToken,
      config.telegramAllowedChatIds,
      this.buildTelegramHandlers(),
      this.logger
    );
  }

  static async create(config?: AppConfig, logger?: Logger): Promise<AppRuntime> {
    loadDotenv();
    const resolvedConfig = config ?? loadConfig();
    const resolvedLogger = logger ?? createLogger();

    const runtime = new AppRuntime(resolvedConfig, resolvedLogger);
    await runtime.storageDriver.init();
    await runtime.metrics.hydrate();
    return runtime;
  }

  async start(): Promise<void> {
    if (this.started) {
      return;
    }

    this.started = true;
    this.positionMonitor.start();
    await this.telegram.start();

    if (!this.config.enableReplayMode) {
      await this.subscriptions.start();
    }

    this.logger.info(
      {
        mode: this.modeController.getMode(),
        paperTrade: this.config.paperTrade,
        enableLiveTrading: this.config.enableLiveTrading,
        storageBackend: this.config.storageBackend,
        replayMode: this.config.enableReplayMode
      },
      "Runtime started"
    );
  }

  async stop(): Promise<void> {
    if (!this.started) {
      await this.storageDriver.close();
      return;
    }

    this.positionMonitor.stop();
    await this.subscriptions.stop();
    await this.pipeline.waitForIdle();
    await this.telegram.stop();
    await this.storageDriver.close();
    this.started = false;
  }

  async ingestCandidate(candidate: Parameters<StrategyPipeline["ingest"]>[0]): Promise<void> {
    await this.pipeline.ingest(candidate);
  }

  async runReplay(filePath = this.config.replayFile, speed = this.config.replaySpeed): Promise<ReplayResult> {
    const replayer = new Replayer({ speed });
    const replay = await replayer.replay(filePath, async (candidate) => {
      await this.pipeline.ingest(candidate);
    });

    await this.pipeline.waitForIdle();

    return {
      replay,
      counters: this.metrics.snapshot()
    };
  }

  getMode(): TradeMode {
    return this.modeController.getMode();
  }

  async getHealthSnapshot(): Promise<HealthSnapshot> {
    const openPositions = await this.positionStore.listOpen();
    return buildHealthSnapshot({
      mode: this.modeController.getMode(),
      openPositions: openPositions.length,
      queueDepth: this.pipeline.queueDepth,
      counters: this.metrics.snapshot(),
      degraded: false
    });
  }

  async getStatusText(): Promise<string> {
    const health = await this.getHealthSnapshot();
    return [
      `mode=${health.mode}`,
      `status=${health.status}`,
      `open_positions=${health.openPositions}`,
      `queue_depth=${health.queueDepth}`,
      `candidates_seen=${health.counters.candidates_seen ?? 0}`,
      `execution_success=${health.counters.execution_success ?? 0}`,
      `execution_failures=${health.counters.execution_failures ?? 0}`
    ].join("\n");
  }

  async getPositionsText(): Promise<string> {
    const positions = await this.positionStore.listOpen();
    if (positions.length === 0) {
      return "No open positions";
    }

    return positions
      .slice(0, 10)
      .map(
        (position) =>
          `${position.positionId} mint=${position.mint} entry=${position.entryPriceUsd.toFixed(8)} unrealized=${(position.unrealizedPnlUsd ?? 0).toFixed(4)} USD`
      )
      .join("\n");
  }

  async getPnlText(): Promise<string> {
    const positions = await this.positionStore.listRecent(500);
    const realized = positions
      .filter((position) => position.status === "closed")
      .reduce((sum, position) => sum + (position.realizedPnlUsd ?? 0), 0);
    const unrealized = positions
      .filter((position) => position.status === "open")
      .reduce((sum, position) => sum + (position.unrealizedPnlUsd ?? 0), 0);

    return `realized=${realized.toFixed(4)} USD\nunrealized=${unrealized.toFixed(4)} USD`;
  }

  async getLastCandidatesText(): Promise<string> {
    const summaries = await this.getRecentDecisionSummaries(10);
    return formatDecisionHistorySummaryRows(summaries);
  }

  async getRecentDecisionSummaries(limit = 10): Promise<DecisionHistorySummaryRow[]> {
    const decisions = await this.candidatesRepo.listRecent(limit);
    return summarizeDecisionHistory(decisions);
  }

  async getRecentDecisionSummaryExport(
    query: DecisionSummaryExportQuery = {}
  ): Promise<DecisionSummaryExportRow[]> {
    const baseLimit = query.limit ?? 100;
    const fetchLimit = Math.min(2_000, Math.max(100, baseLimit * 5));
    const summaries = await this.getRecentDecisionSummaries(fetchLimit);
    return filterDecisionHistorySummaries(summaries, query);
  }

  async getDecisionSummaryAnalytics(
    query: DecisionSummaryExportQuery = {}
  ): Promise<DecisionSummaryAnalytics> {
    const rows = await this.getRecentDecisionSummaryExport(query);
    return aggregateDecisionSummaryAnalytics(rows);
  }

  async getDecisionSummaryAnalyticsText(
    query: DecisionSummaryExportQuery = {}
  ): Promise<string> {
    const analytics = await this.getDecisionSummaryAnalytics(query);
    return formatDecisionSummaryAnalytics(analytics);
  }

  getSafeConfigText(): string {
    return [
      `RPC_HTTP_URL=${this.config.rpcHttpUrl}`,
      `RPC_WS_URL=${this.config.rpcWsUrl}`,
      `JUPITER_BASE_URL=${this.config.jupiterBaseUrl}`,
      `PAPER_TRADE=${this.config.paperTrade}`,
      `ENABLE_LIVE_TRADING=${this.config.enableLiveTrading}`,
      `BUY_SIZE_USD=${this.config.buySizeUsd}`,
      `MAX_OPEN_POSITIONS=${this.config.maxOpenPositions}`,
      `STORAGE_BACKEND=${this.config.storageBackend}`
    ].join("\n");
  }

  async getRecentPositions(): Promise<Position[]> {
    return this.positionStore.listRecent(20);
  }

  private buildTelegramHandlers(): TelegramControlHandlers {
    return {
      status: async () => this.getStatusText(),
      mode: async () => `Current mode: ${this.modeController.getMode()}`,
      paperOn: async () => this.modeController.paperOn(),
      paperOff: async () => this.modeController.paperOff(),
      liveOn: async () => this.modeController.liveOn(),
      liveOff: async () => this.modeController.liveOff(),
      positions: async () => this.getPositionsText(),
      pnl: async () => this.getPnlText(),
      lastCandidates: async () => this.getLastCandidatesText(),
      health: async () => JSON.stringify(await this.getHealthSnapshot()),
      configSafe: async () => this.getSafeConfigText(),
      decisionAnalytics: async (query) => this.getDecisionSummaryAnalyticsText(query),
      decisionExport: async (query) =>
        formatDecisionHistorySummaryRows(await this.getRecentDecisionSummaryExport(query))
    };
  }
}
