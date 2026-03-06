import type { Logger } from "pino";
import type { AppConfig } from "../config/schema.js";
import { USDC_MINT, WRAPPED_SOL_MINT } from "../core/constants.js";
import { createId } from "../core/ids.js";
import type {
  CandidateToken,
  CandidateDecisionRecord,
  CreatorStats,
  QuoteData,
  TradeIntent,
  TradeMode
} from "../core/types.js";
import type { TradeExecutor } from "../execution/executor.js";
import type { JupiterAdapter } from "../execution/jupiterAdapter.js";
import { shrinkOrderForImpact } from "../execution/txBuilder.js";
import { PositionStore } from "../portfolio/positionStore.js";
import { ReplayRecorder } from "../replay/recorder.js";
import { runHardFilters } from "../strategy/hardFilters.js";
import { evaluateRisk, resolveBuySize } from "../strategy/riskEngine.js";
import { scoreCandidate } from "../strategy/scoring.js";
import { CreatorsRepo } from "../storage/repositories/creatorsRepo.js";
import { MetricsRepo } from "../storage/repositories/metricsRepo.js";
import { CandidatesRepo } from "../storage/repositories/candidatesRepo.js";
import { PositionsRepo } from "../storage/repositories/positionsRepo.js";
import { LatencyTracker } from "../telemetry/latency.js";
import { MetricsCollector } from "../telemetry/metrics.js";

class ExecutionQueue {
  private readonly queue: Array<() => Promise<void>> = [];
  private running = false;
  private idleResolvers: Array<() => void> = [];

  get depth(): number {
    return this.queue.length + (this.running ? 1 : 0);
  }

  enqueue(task: () => Promise<void>): void {
    this.queue.push(task);
    void this.drain();
  }

  waitForIdle(): Promise<void> {
    if (!this.running && this.queue.length === 0) {
      return Promise.resolve();
    }

    return new Promise((resolve) => {
      this.idleResolvers.push(resolve);
    });
  }

  private async drain(): Promise<void> {
    if (this.running) {
      return;
    }
    this.running = true;

    while (this.queue.length > 0) {
      const task = this.queue.shift();
      if (!task) {
        continue;
      }

      try {
        await task();
      } catch {
        // Task-level errors are logged by caller, queue continues.
      }
    }

    this.running = false;
    for (const resolve of this.idleResolvers) {
      resolve();
    }
    this.idleResolvers = [];
  }
}

export interface PipelineDependencies {
  config: AppConfig;
  logger: Logger;
  candidatesRepo: CandidatesRepo;
  creatorsRepo: CreatorsRepo;
  positionsRepo: PositionsRepo;
  metricsRepo: MetricsRepo;
  metrics: MetricsCollector;
  positionStore: PositionStore;
  executor: TradeExecutor;
  jupiterAdapter: JupiterAdapter;
  recorder: ReplayRecorder;
  getMode(): TradeMode;
  minScoreToTrade: number;
}

export class StrategyPipeline {
  private readonly executionQueue = new ExecutionQueue();
  private consecutiveExecutionFailures = 0;

  constructor(private readonly deps: PipelineDependencies) {}

  get queueDepth(): number {
    return this.executionQueue.depth;
  }

  async waitForIdle(): Promise<void> {
    await this.executionQueue.waitForIdle();
  }

  async ingest(candidate: CandidateToken): Promise<void> {
    const nowMs = Date.now();
    const latencyTracker = new LatencyTracker(candidate.detectedAt);
    latencyTracker.markParsed(nowMs);

    await this.deps.metrics.increment("candidates_seen", 1);
    await this.deps.recorder.record(candidate);

    const duplicateMint = await this.deps.candidatesRepo.hasSeenMint(candidate.mint);
    await this.deps.candidatesRepo.markSeen(candidate);

    const creatorStats = await this.deps.creatorsRepo.get(candidate.creator);
    const hardFilter = runHardFilters({
      candidate,
      duplicateMint,
      creatorStats,
      minLiquiditySol: this.deps.config.hardMinLiquiditySol,
      maxDevAllocationPct: this.deps.config.hardMaxDevAllocationPct,
      maxTop10Pct: this.deps.config.hardMaxTop10Pct,
      minFirstBuyers: this.deps.config.hardMinFirstBuyers,
      nowMs
    });
    latencyTracker.markFiltered();

    if (!hardFilter.passed) {
      const decision: CandidateDecisionRecord = {
        candidate,
        hardFilter,
        action: "rejected_hard",
        decidedAt: Date.now()
      };

      await this.deps.candidatesRepo.saveDecision(decision);
      await this.deps.metrics.increment("candidates_rejected_hard", 1);
      await this.updateCreatorStats(candidate.creator, (stats) => ({
        ...stats,
        hardRejects: stats.hardRejects + 1
      }));
      await this.persistLatency(candidate.candidateId, latencyTracker);
      return;
    }

    const score = scoreCandidate({
      candidate,
      creatorStats,
      nowMs: Date.now()
    });
    latencyTracker.markScored();

    let buySizing = resolveBuySize({
      buySizeUsd: this.deps.config.buySizeUsd,
      buySizeSolOverride: this.deps.config.buySizeSol,
      solPriceUsd: this.deps.config.solPriceFallbackUsd
    });

    let preQuote: QuoteData | undefined;
    try {
      preQuote = await this.deps.jupiterAdapter.fetchQuote({
        inputMint: WRAPPED_SOL_MINT,
        outputMint: candidate.mint,
        amountLamports: buySizing.amountInLamports,
        slippageBps: this.deps.config.defaultSlippageBps
      });

      const adjustedUsd = shrinkOrderForImpact({
        buySizeUsd: buySizing.buySizeUsd,
        estimatedPriceImpactBps: preQuote.priceImpactBps,
        maxPriceImpactBps: this.deps.config.maxPriceImpactBps
      });

      if (adjustedUsd < buySizing.buySizeUsd && adjustedUsd >= this.deps.config.minViableTradeUsd) {
        buySizing = resolveBuySize({
          buySizeUsd: adjustedUsd,
          buySizeSolOverride: undefined,
          solPriceUsd: this.deps.config.solPriceFallbackUsd
        });

        preQuote = await this.deps.jupiterAdapter.fetchQuote({
          inputMint: WRAPPED_SOL_MINT,
          outputMint: candidate.mint,
          amountLamports: buySizing.amountInLamports,
          slippageBps: this.deps.config.defaultSlippageBps
        });
      }
    } catch (error) {
      this.deps.logger.warn(
        {
          candidateId: candidate.candidateId,
          err: error
        },
        "Pre-risk quote fetch failed. Risk engine will continue with conservative defaults"
      );
    }

    const intent: TradeIntent = {
      intentId: createId("intent"),
      candidateId: candidate.candidateId,
      mint: candidate.mint,
      inputMint: WRAPPED_SOL_MINT,
      outputMint: candidate.mint,
      buySizeUsd: buySizing.buySizeUsd,
      buySizeSol: buySizing.buySizeSol,
      amountInLamports: buySizing.amountInLamports,
      slippageBps: this.deps.config.defaultSlippageBps,
      requestedAt: Date.now()
    };

    const openPositions = await this.deps.positionStore.listOpen();
    const dayStartMs = new Date().setUTCHours(0, 0, 0, 0);
    const dailyRealizedLossUsd = await this.deps.positionsRepo.getDailyRealizedLossUsd(dayStartMs);

    const risk = evaluateRisk({
      mode: this.deps.getMode(),
      enableLiveTrading: this.deps.config.enableLiveTrading,
      openPositions: openPositions.length,
      maxOpenPositions: this.deps.config.maxOpenPositions,
      dailyRealizedLossUsd,
      maxDailyLossUsd: this.deps.config.maxDailyLossUsd,
      buySizeUsd: intent.buySizeUsd,
      minViableTradeUsd: this.deps.config.minViableTradeUsd,
      stopLossPct: this.deps.config.stopLossPct,
      maxPerTradeLossUsd: this.deps.config.maxPerTradeLossUsd,
      requiredSlippageBps: intent.slippageBps,
      maxSlippageBps: this.deps.config.maxSlippageBps,
      estimatedPriceImpactBps: preQuote?.priceImpactBps,
      maxPriceImpactBps: this.deps.config.maxPriceImpactBps,
      consecutiveExecutionFailures: this.consecutiveExecutionFailures,
      cooldownAfterFailures: this.deps.config.executionCooldownAfterFailures,
      nowMs: Date.now()
    });
    latencyTracker.markRisked();

    if (score.totalScore < this.deps.minScoreToTrade) {
      risk.allowed = false;
      risk.reasons.push(
        `Score ${score.totalScore.toFixed(2)} below threshold ${this.deps.minScoreToTrade.toFixed(2)}`
      );
    }

    if (!risk.allowed) {
      const decision: CandidateDecisionRecord = {
        candidate,
        hardFilter,
        score,
        risk,
        action: "rejected_risk",
        decidedAt: Date.now()
      };

      await this.deps.candidatesRepo.saveDecision(decision);
      await this.deps.metrics.increment("candidates_rejected_risk", 1);
      await this.updateCreatorStats(candidate.creator, (stats) => ({
        ...stats,
        riskRejects: stats.riskRejects + 1
      }));
      await this.persistLatency(candidate.candidateId, latencyTracker);
      return;
    }

    this.executionQueue.enqueue(async () => {
      await this.deps.metrics.increment("execution_attempts", 1);

      const request = {
        requestId: createId("exec"),
        mode: this.deps.getMode(),
        intent,
        submittedAt: Date.now(),
        maxRetries: this.deps.config.maxExecutionRetries
      };

      const execution = await this.deps.executor.execute(request, preQuote);
      latencyTracker.markExecuted();
      await this.deps.candidatesRepo.saveExecution(execution);

      const action: CandidateDecisionRecord["action"] = execution.success
        ? "executed"
        : "execution_failed";

      const decision: CandidateDecisionRecord = {
        candidate,
        hardFilter,
        score,
        risk,
        action,
        decidedAt: Date.now()
      };
      await this.deps.candidatesRepo.saveDecision(decision);

      if (execution.success) {
        this.consecutiveExecutionFailures = 0;
        await this.deps.metrics.increment("execution_success", 1);
        await this.deps.metrics.increment(
          request.mode === "paper" ? "paper_trades" : "live_trades",
          1
        );

        const position = await this.deps.positionStore.openFromExecution(intent, execution);
        if (position) {
          await this.deps.metrics.increment("positions_opened", 1);
        }

        await this.updateCreatorStats(candidate.creator, (stats) => ({
          ...stats,
          successfulTrades: stats.successfulTrades + 1,
          executionFailures: 0
        }));
      } else {
        this.consecutiveExecutionFailures += 1;
        await this.deps.metrics.increment("execution_failures", 1);
        await this.updateCreatorStats(candidate.creator, (stats) => {
          const nextFailures = stats.executionFailures + 1;
          const cooldownUntil =
            this.deps.config.executionCooldownAfterFailures > 0 &&
            nextFailures >= this.deps.config.executionCooldownAfterFailures
              ? Date.now() + 5 * 60_000
              : stats.cooldownUntil;

          return {
            ...stats,
            executionFailures: nextFailures,
            cooldownUntil
          };
        });
      }

      await this.persistLatency(candidate.candidateId, latencyTracker);
    });
  }

  private async updateCreatorStats(
    creator: string,
    updateFn: (stats: CreatorStats) => CreatorStats
  ): Promise<void> {
    if (!creator || creator === "unknown") {
      return;
    }

    const existing = await this.deps.creatorsRepo.get(creator);
    const base: CreatorStats =
      existing ?? {
        creator,
        seen: 0,
        hardRejects: 0,
        riskRejects: 0,
        executionFailures: 0,
        successfulTrades: 0,
        blacklisted: false,
        updatedAt: Date.now()
      };

    const updated = updateFn({ ...base, seen: base.seen + 1, updatedAt: Date.now() });
    await this.deps.creatorsRepo.save({ ...updated, updatedAt: Date.now() });
  }

  private async persistLatency(candidateId: string, tracker: LatencyTracker): Promise<void> {
    const sample = tracker.toSample(candidateId);
    await this.deps.metricsRepo.saveLatency(sample);
  }
}

export const STATUS_OUTPUT_MINT = USDC_MINT;
