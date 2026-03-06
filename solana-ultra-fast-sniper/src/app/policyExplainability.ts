import type {
  CandidateDecisionAction,
  HardFilterResult,
  NormalizedLiquiditySemantics,
  PolicyBlockReason,
  PolicyExplainabilitySnapshot,
  RiskDecision,
  ScoreBreakdown
} from "../core/types.js";

export interface PolicyExplainabilityInput {
  action: CandidateDecisionAction;
  hardFilter: HardFilterResult;
  risk?: RiskDecision | undefined;
  score?: ScoreBreakdown | undefined;
  liquiditySemantics?: NormalizedLiquiditySemantics | undefined;
}

function buildBlockReasons(input: PolicyExplainabilityInput): PolicyBlockReason[] {
  if (input.action === "rejected_hard") {
    return input.hardFilter.reasons.map((reason) => ({
      source: "hard_filter",
      code: reason.code,
      message: reason.message
    }));
  }

  if (input.action === "rejected_risk") {
    return (input.risk?.reasons ?? []).map((reason) => ({
      source: "risk",
      message: reason
    }));
  }

  return [];
}

function classifyOutcome(
  action: CandidateDecisionAction,
  hardFilterFlags: string[],
  riskFlags: string[]
): PolicyExplainabilitySnapshot["gatingOutcome"]["kind"] {
  if (action === "rejected_hard" || action === "rejected_risk") {
    return "hard_block";
  }

  return hardFilterFlags.length > 0 || riskFlags.length > 0 ? "caution_only" : "clear";
}

function resolveBlockStage(
  action: CandidateDecisionAction
): PolicyExplainabilitySnapshot["gatingOutcome"]["blockStage"] {
  if (action === "rejected_hard") {
    return "hard_filter";
  }
  if (action === "rejected_risk") {
    return "risk";
  }
  return "none";
}

function summarizeLiquiditySemantics(
  liquiditySemantics: NormalizedLiquiditySemantics | undefined
): PolicyExplainabilitySnapshot["liquiditySemantics"] {
  if (!liquiditySemantics) {
    return undefined;
  }

  return {
    normalizedLiquiditySol: liquiditySemantics.normalizedLiquiditySol,
    declaredLaunchLiquiditySol: liquiditySemantics.declaredLaunchLiquiditySol,
    observedReserveLiquiditySol: liquiditySemantics.observedReserveLiquiditySol,
    liquiditySignalKind: liquiditySemantics.liquiditySignalKind,
    signalAgreement: liquiditySemantics.signalAgreement,
    confidence: liquiditySemantics.confidence,
    launchMechanism: liquiditySemantics.launchMechanism,
    poolMechanism: liquiditySemantics.poolMechanism
  };
}

export function buildPolicyExplainabilitySnapshot(
  input: PolicyExplainabilityInput
): PolicyExplainabilitySnapshot {
  const hardFilterFlags = [...input.hardFilter.flags];
  const riskFlags = [...(input.risk?.flags ?? [])];

  return {
    liquiditySemantics: summarizeLiquiditySemantics(input.liquiditySemantics),
    scoringAdjustments: {
      liquiditySemanticsDelta: input.score?.liquiditySemanticsAdjustment,
      totalScore: input.score?.totalScore
    },
    riskSignals: {
      hardFilterFlags,
      riskFlags
    },
    gatingOutcome: {
      action: input.action,
      kind: classifyOutcome(input.action, hardFilterFlags, riskFlags),
      blockStage: resolveBlockStage(input.action),
      blockReasons: buildBlockReasons(input)
    }
  };
}
