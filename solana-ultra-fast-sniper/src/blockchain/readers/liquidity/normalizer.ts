import type {
  LaunchMechanismType,
  LiquidityPoolSnapshot,
  LiquiditySignalAgreement,
  LiquiditySignalConfidence,
  LiquiditySignalKind,
  NormalizedLaunchLiquiditySnapshot,
  PoolMechanismType,
  ReaderResultStatus
} from "../types.js";

const DIVERGENCE_RATIO_THRESHOLD = 0.2;

function ratioDifference(left: number, right: number): number {
  const denominator = Math.max(Math.abs(left), Math.abs(right), 1e-9);
  return Math.abs(left - right) / denominator;
}

function normalizeMechanisms(input: LiquidityPoolSnapshot): {
  launchMechanism: LaunchMechanismType;
  poolMechanism: PoolMechanismType;
} {
  const launchMechanism =
    input.launchMechanismHint ??
    (input.sourceId?.startsWith("pump_style") ? "bonding_curve" : "unknown");

  const poolMechanism =
    input.poolMechanismHint ??
    (input.recognizedPool && launchMechanism === "bonding_curve" ? "bonding_curve_pool" : "unknown");

  return {
    launchMechanism,
    poolMechanism
  };
}

function resolveStatus(input: {
  kind: LiquiditySignalKind;
  confidence: LiquiditySignalConfidence;
}): ReaderResultStatus {
  if (input.kind === "unavailable") {
    return "unavailable";
  }

  if (input.kind === "combined" && input.confidence === "high") {
    return "complete";
  }

  return "partial";
}

export function normalizeLaunchLiquiditySnapshot(
  sourceSnapshot: LiquidityPoolSnapshot
): NormalizedLaunchLiquiditySnapshot {
  const { launchMechanism, poolMechanism } = normalizeMechanisms(sourceSnapshot);
  const declared = sourceSnapshot.declaredLaunchLiquiditySol;
  const observed = sourceSnapshot.observedReserveLiquiditySol;

  let kind: LiquiditySignalKind = "unavailable";
  let agreement: LiquiditySignalAgreement = "unavailable";
  let confidence: LiquiditySignalConfidence = "unavailable";
  let normalizedLiquiditySol: number | undefined;
  const warnings = [...sourceSnapshot.metadata.warnings];

  if (declared !== undefined && observed !== undefined) {
    kind = "combined";
    const divergence = ratioDifference(declared, observed);

    if (divergence <= DIVERGENCE_RATIO_THRESHOLD) {
      agreement = "aligned";
      confidence = launchMechanism !== "unknown" && poolMechanism !== "unknown" ? "high" : "medium";
      normalizedLiquiditySol = (declared + observed) / 2;
    } else {
      agreement = "divergent";
      confidence = "low";
      normalizedLiquiditySol = observed;
      warnings.push(
        `declared_observed_liquidity_divergence:${(divergence * 100).toFixed(2)}pct`
      );
    }
  } else if (declared !== undefined) {
    kind = "declared";
    agreement = "single_signal";
    confidence = launchMechanism !== "unknown" ? "medium" : "low";
    normalizedLiquiditySol = declared;
    warnings.push("observed_reserve_signal_missing");
  } else if (observed !== undefined) {
    kind = "observed";
    agreement = "single_signal";
    confidence = poolMechanism !== "unknown" ? "medium" : "low";
    normalizedLiquiditySol = observed;
    warnings.push("declared_launch_liquidity_missing");
  } else {
    warnings.push("declared_and_observed_liquidity_unavailable");
  }

  const status = resolveStatus({
    kind,
    confidence
  });

  return {
    mint: sourceSnapshot.mint,
    sourceId: sourceSnapshot.sourceId,
    sourceProgram: sourceSnapshot.sourceProgram,
    launchMechanism,
    poolMechanism,
    declaredLaunchLiquiditySol: declared,
    observedReserveLiquiditySol: observed,
    normalizedLiquiditySol,
    liquiditySignalKind: kind,
    signalAgreement: agreement,
    confidence,
    metadata: {
      source: sourceSnapshot.metadata.source,
      status,
      cached: sourceSnapshot.metadata.cached,
      complete: status === "complete",
      observedAt: sourceSnapshot.metadata.observedAt,
      warnings: [...new Set(warnings)]
    }
  };
}

