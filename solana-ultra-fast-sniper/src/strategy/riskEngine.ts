import { LAMPORTS_PER_SOL } from "../core/constants.js";
import type { NormalizedLiquiditySemantics, RiskDecision, TradeMode } from "../core/types.js";

export interface RiskInput {
  mode: TradeMode;
  enableLiveTrading: boolean;
  openPositions: number;
  maxOpenPositions: number;
  dailyRealizedLossUsd: number;
  maxDailyLossUsd: number;
  buySizeUsd: number;
  minViableTradeUsd: number;
  stopLossPct: number;
  maxPerTradeLossUsd: number;
  requiredSlippageBps: number;
  maxSlippageBps: number;
  estimatedPriceImpactBps?: number | undefined;
  maxPriceImpactBps: number;
  liquiditySemantics?: NormalizedLiquiditySemantics | undefined;
  consecutiveExecutionFailures: number;
  cooldownAfterFailures: number;
  nowMs: number;
}

export interface BuySizeInput {
  buySizeUsd: number;
  buySizeSolOverride?: number | undefined;
  solPriceUsd: number;
}

export interface BuySizeResult {
  buySizeUsd: number;
  buySizeSol: number;
  amountInLamports: bigint;
}

export function resolveBuySize(input: BuySizeInput): BuySizeResult {
  const buySizeSol = input.buySizeSolOverride && input.buySizeSolOverride > 0
    ? input.buySizeSolOverride
    : input.buySizeUsd / input.solPriceUsd;

  const lamports = Math.max(1, Math.floor(buySizeSol * LAMPORTS_PER_SOL));
  const buySizeUsd = input.buySizeSolOverride && input.buySizeSolOverride > 0
    ? input.buySizeSolOverride * input.solPriceUsd
    : input.buySizeUsd;

  return {
    buySizeUsd,
    buySizeSol,
    amountInLamports: BigInt(lamports)
  };
}

export function estimateWorstCaseLossUsd(
  buySizeUsd: number,
  stopLossPct: number,
  slippageBps: number
): number {
  const stopLoss = buySizeUsd * (stopLossPct / 100);
  const slippage = buySizeUsd * (slippageBps / 10_000);
  return stopLoss + slippage;
}

function evaluateLiquidityRiskFlags(
  semantics: NormalizedLiquiditySemantics | undefined
): string[] {
  if (!semantics || semantics.liquiditySignalKind === "unavailable") {
    return ["liquidity_semantics_unavailable"];
  }

  const flags = new Set<string>();

  if (semantics.signalAgreement === "divergent") {
    flags.add("liquidity_signal_divergent");
  }

  if (semantics.confidence === "low" || semantics.confidence === "unavailable") {
    flags.add("liquidity_confidence_low");
  }

  if (semantics.signalAgreement === "single_signal" && semantics.confidence === "medium") {
    flags.add("liquidity_single_signal_medium_confidence");
  }

  return [...flags];
}

export function evaluateRisk(input: RiskInput): RiskDecision {
  const reasons: string[] = [];
  const flags = evaluateLiquidityRiskFlags(input.liquiditySemantics);

  if (input.mode === "live" && !input.enableLiveTrading) {
    reasons.push("Live trading requested while ENABLE_LIVE_TRADING=false");
  }

  if (input.openPositions >= input.maxOpenPositions) {
    reasons.push(`Max open positions reached: ${input.openPositions}/${input.maxOpenPositions}`);
  }

  if (input.dailyRealizedLossUsd >= input.maxDailyLossUsd) {
    reasons.push(
      `Daily realized loss ${input.dailyRealizedLossUsd.toFixed(2)} exceeded cap ${input.maxDailyLossUsd.toFixed(2)}`
    );
  }

  if (input.buySizeUsd < input.minViableTradeUsd) {
    reasons.push(
      `Trade size ${input.buySizeUsd.toFixed(4)} USD below minimum viable ${input.minViableTradeUsd.toFixed(4)} USD`
    );
  }

  if (input.requiredSlippageBps > input.maxSlippageBps) {
    reasons.push(
      `Required slippage ${input.requiredSlippageBps} bps exceeds cap ${input.maxSlippageBps} bps`
    );
  }

  if (
    input.estimatedPriceImpactBps !== undefined &&
    input.estimatedPriceImpactBps > input.maxPriceImpactBps
  ) {
    reasons.push(
      `Estimated price impact ${input.estimatedPriceImpactBps} bps exceeds ${input.maxPriceImpactBps} bps`
    );
  }

  if (
    input.cooldownAfterFailures > 0 &&
    input.consecutiveExecutionFailures >= input.cooldownAfterFailures
  ) {
    reasons.push(
      `Execution failure cooldown active: ${input.consecutiveExecutionFailures} consecutive failures`
    );
  }

  const estimatedWorstCaseLossUsd = estimateWorstCaseLossUsd(
    input.buySizeUsd,
    input.stopLossPct,
    input.requiredSlippageBps
  );

  if (estimatedWorstCaseLossUsd > input.maxPerTradeLossUsd) {
    reasons.push(
      `Worst-case trade loss ${estimatedWorstCaseLossUsd.toFixed(4)} USD exceeds cap ${input.maxPerTradeLossUsd.toFixed(4)} USD`
    );
  }

  return {
    allowed: reasons.length === 0,
    reasons,
    flags,
    evaluatedAt: input.nowMs,
    estimatedWorstCaseLossUsd,
    requiredSlippageBps: input.requiredSlippageBps
  };
}
