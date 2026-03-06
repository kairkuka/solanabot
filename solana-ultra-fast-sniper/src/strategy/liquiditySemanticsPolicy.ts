import type { NormalizedLiquiditySemantics, TradeMode } from "../core/types.js";

const DIVERGENT_SIGNAL_PRICE_IMPACT_RATIO = 0.7;
const UNAVAILABLE_SIGNAL_PRICE_IMPACT_RATIO = 0.85;
const UNAVAILABLE_SIGNAL_SLIPPAGE_RATIO = 0.85;

function isLowConfidence(semantics: NormalizedLiquiditySemantics): boolean {
  return semantics.confidence === "low" || semantics.confidence === "unavailable";
}

function toThreshold(value: number, ratio: number): number {
  return Math.max(1, Math.floor(value * ratio));
}

export function buildLiquiditySemanticsFlags(
  semantics: NormalizedLiquiditySemantics | undefined
): string[] {
  if (!semantics || semantics.liquiditySignalKind === "unavailable") {
    return ["liquidity_semantics_unavailable"];
  }

  const flags = new Set<string>();

  if (semantics.signalAgreement === "divergent") {
    flags.add("liquidity_signal_divergent");
  }

  if (isLowConfidence(semantics)) {
    flags.add("liquidity_confidence_low");
  }

  if (semantics.signalAgreement === "single_signal" && semantics.confidence === "medium") {
    flags.add("liquidity_single_signal_medium_confidence");
  }

  return [...flags];
}

export interface LiquiditySemanticsGatingInput {
  mode: TradeMode;
  liquiditySemantics?: NormalizedLiquiditySemantics | undefined;
  estimatedPriceImpactBps?: number | undefined;
  requiredSlippageBps: number;
  maxPriceImpactBps: number;
  maxSlippageBps: number;
}

export function evaluateLiquiditySemanticsLiveBlocks(input: LiquiditySemanticsGatingInput): string[] {
  if (input.mode !== "live") {
    return [];
  }

  const reasons = new Set<string>();
  const semantics = input.liquiditySemantics;
  const hasWeakPriceImpact =
    input.estimatedPriceImpactBps !== undefined &&
    input.estimatedPriceImpactBps >=
      toThreshold(input.maxPriceImpactBps, DIVERGENT_SIGNAL_PRICE_IMPACT_RATIO);

  if (
    semantics?.signalAgreement === "divergent" &&
    isLowConfidence(semantics)
  ) {
    reasons.add("Live block: divergent liquidity semantics with low confidence");
  }

  if (semantics?.signalAgreement === "divergent" && hasWeakPriceImpact) {
    reasons.add(
      `Live block: divergent liquidity semantics with elevated price impact (${input.estimatedPriceImpactBps} bps)`
    );
  }

  const liquidityUnavailable = !semantics || semantics.liquiditySignalKind === "unavailable";
  const weakExecutionConditions =
    (input.estimatedPriceImpactBps !== undefined &&
      input.estimatedPriceImpactBps >=
        toThreshold(input.maxPriceImpactBps, UNAVAILABLE_SIGNAL_PRICE_IMPACT_RATIO)) ||
    input.requiredSlippageBps >= toThreshold(input.maxSlippageBps, UNAVAILABLE_SIGNAL_SLIPPAGE_RATIO);

  if (liquidityUnavailable && weakExecutionConditions) {
    reasons.add("Live block: liquidity semantics unavailable under weak execution conditions");
  }

  return [...reasons];
}
