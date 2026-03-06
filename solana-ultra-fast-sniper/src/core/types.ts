export type TradeMode = "paper" | "live";

export type PositionStatus = "open" | "closed";

export type PositionCloseReason =
  | "stop_loss"
  | "take_profit"
  | "timeout"
  | "trailing_stop"
  | "manual"
  | "risk_reject"
  | "unknown";

export interface RawEventRef {
  source: string;
  signature?: string | undefined;
  slot?: number | undefined;
  raw: string;
}

export interface CandidateToken {
  candidateId: string;
  sourceProgram: string;
  mint: string;
  creator: string;
  detectedAt: number;
  initialLiquiditySol?: number | undefined;
  devAllocationPct?: number | undefined;
  top10HolderPct?: number | undefined;
  firstBuyerCount?: number | undefined;
  sellable?: boolean | undefined;
  migrationState?: "pre" | "migrating" | "post" | "unknown" | undefined;
  tags: string[];
  rawEventRef: RawEventRef;
}

export interface ParsedLaunchEvent {
  parserId: string;
  sourceProgram: string;
  parsedAt: number;
  parseWarnings: string[];
  parseErrors: string[];
  rawEventRef: RawEventRef;
  candidate?: CandidateToken | undefined;
}

export interface HardFilterReason {
  code:
    | "insufficient_liquidity"
    | "dev_allocation_too_high"
    | "top10_too_concentrated"
    | "insufficient_first_buyers"
    | "not_sellable"
    | "creator_blacklisted"
    | "duplicate_mint"
    | "creator_cooldown"
    | "invalid_candidate";
  message: string;
}

export interface HardFilterResult {
  passed: boolean;
  reasons: HardFilterReason[];
  flags: string[];
  checkedAt: number;
}

export interface ScoreFactor {
  name:
    | "liquidity"
    | "holders"
    | "creator"
    | "first_buyers"
    | "migration"
    | "momentum"
    | "sellability";
  weight: number;
  value: number;
  contribution: number;
}

export type LiquiditySignalKind = "declared" | "observed" | "combined" | "unavailable";
export type LiquiditySignalAgreement = "aligned" | "divergent" | "single_signal" | "unavailable";
export type LiquiditySignalConfidence = "high" | "medium" | "low" | "unavailable";
export type LaunchMechanismType = "bonding_curve" | "amm_pool" | "unknown";
export type PoolMechanismType = "bonding_curve_pool" | "amm_pool" | "unknown";

export interface NormalizedLiquiditySemantics {
  normalizedLiquiditySol?: number | undefined;
  declaredLaunchLiquiditySol?: number | undefined;
  observedReserveLiquiditySol?: number | undefined;
  liquiditySignalKind: LiquiditySignalKind;
  signalAgreement: LiquiditySignalAgreement;
  confidence: LiquiditySignalConfidence;
  launchMechanism: LaunchMechanismType;
  poolMechanism: PoolMechanismType;
}

export interface ScoreBreakdown {
  candidateId: string;
  totalScore: number;
  factors: ScoreFactor[];
  explanations: string[];
  liquiditySemanticsAdjustment: number;
  scoredAt: number;
}

export interface EnrichmentStepSnapshot {
  stepId: string;
  durationMs: number;
  timedOut: boolean;
  warnings: string[];
  failures: string[];
  appliedFields: string[];
  skippedReason?: string | undefined;
}

export interface EnrichmentSnapshot {
  candidateId: string;
  startedAt: number;
  endedAt: number;
  steps: EnrichmentStepSnapshot[];
  warningCount: number;
  failureCount: number;
}

export interface TradeIntent {
  intentId: string;
  candidateId: string;
  mint: string;
  inputMint: string;
  outputMint: string;
  buySizeUsd: number;
  buySizeSol: number;
  amountInLamports: bigint;
  slippageBps: number;
  requestedAt: number;
}

export interface RiskDecision {
  allowed: boolean;
  reasons: string[];
  flags: string[];
  evaluatedAt: number;
  estimatedWorstCaseLossUsd: number;
  requiredSlippageBps: number;
  suggestedBuySizeUsd?: number | undefined;
}

export interface ExecutionRequest {
  requestId: string;
  mode: TradeMode;
  intent: TradeIntent;
  submittedAt: number;
  maxRetries: number;
}

export interface ExecutionResult {
  requestId: string;
  candidateId: string;
  success: boolean;
  mode: TradeMode;
  simulated: boolean;
  txId?: string | undefined;
  inAmountLamports: bigint;
  outAmountAtomic: bigint;
  priceImpactBps?: number | undefined;
  effectiveSlippageBps?: number | undefined;
  error?: string | undefined;
  latencyMs: number;
  attempts: number;
  occurredAt: number;
}

export interface Position {
  positionId: string;
  sourceCandidateId: string;
  mint: string;
  status: PositionStatus;
  openedAt: number;
  closedAt?: number | undefined;
  closeReason?: PositionCloseReason | undefined;
  quantityAtomic: bigint;
  entryNotionalUsd: number;
  entryPriceUsd: number;
  exitPriceUsd?: number | undefined;
  realizedPnlUsd?: number | undefined;
  unrealizedPnlUsd?: number | undefined;
  stopLossPct: number;
  takeProfitPct: number;
  timeoutAt: number;
  trailingEnabled: boolean;
  trailingExitPct?: number | undefined;
  highestPriceUsd?: number | undefined;
}

export interface PositionExitDecision {
  shouldExit: boolean;
  reason: PositionCloseReason | "none";
  decidedAt: number;
  updatedHighestPriceUsd?: number | undefined;
}

export interface CreatorStats {
  creator: string;
  seen: number;
  hardRejects: number;
  riskRejects: number;
  executionFailures: number;
  successfulTrades: number;
  blacklisted: boolean;
  cooldownUntil?: number | undefined;
  updatedAt: number;
}

export interface LatencySample {
  id: string;
  candidateId: string;
  detectToParseMs: number;
  parseToFilterMs: number;
  filterToScoreMs: number;
  scoreToRiskMs: number;
  riskToExecuteMs: number;
  endToEndMs: number;
  recordedAt: number;
}

export type CandidateDecisionAction =
  | "rejected_hard"
  | "rejected_risk"
  | "executed"
  | "execution_failed";

export interface PolicyBlockReason {
  source: "hard_filter" | "risk";
  code?: HardFilterReason["code"] | undefined;
  message: string;
}

export interface PolicyExplainabilityLiquiditySemantics {
  normalizedLiquiditySol?: number | undefined;
  declaredLaunchLiquiditySol?: number | undefined;
  observedReserveLiquiditySol?: number | undefined;
  liquiditySignalKind: LiquiditySignalKind;
  signalAgreement: LiquiditySignalAgreement;
  confidence: LiquiditySignalConfidence;
  launchMechanism: LaunchMechanismType;
  poolMechanism: PoolMechanismType;
}

export interface PolicyExplainabilitySnapshot {
  liquiditySemantics?: PolicyExplainabilityLiquiditySemantics | undefined;
  scoringAdjustments: {
    liquiditySemanticsDelta?: number | undefined;
    totalScore?: number | undefined;
  };
  riskSignals: {
    hardFilterFlags: string[];
    riskFlags: string[];
  };
  gatingOutcome: {
    action: CandidateDecisionAction;
    kind: "clear" | "caution_only" | "hard_block";
    blockStage: "none" | "hard_filter" | "risk";
    blockReasons: PolicyBlockReason[];
  };
}

export interface CandidateDecisionRecord {
  candidate: CandidateToken;
  enrichment?: EnrichmentSnapshot | undefined;
  hardFilter: HardFilterResult;
  score?: ScoreBreakdown | undefined;
  risk?: RiskDecision | undefined;
  action: CandidateDecisionAction;
  policyExplainability?: PolicyExplainabilitySnapshot | undefined;
  decidedAt: number;
}

export interface MetricsSnapshot {
  counters: Record<string, number>;
  lastUpdatedAt: number;
}

export interface HealthSnapshot {
  status: "ok" | "degraded";
  mode: TradeMode;
  openPositions: number;
  queueDepth: number;
  counters: Record<string, number>;
  updatedAt: number;
}

export interface ReplayEventRecord {
  recordedAt: number;
  candidate: CandidateToken;
}

export interface QuoteData {
  inAmountLamports: bigint;
  outAmountAtomic: bigint;
  inputMint: string;
  outputMint: string;
  slippageBps: number;
  priceImpactBps?: number | undefined;
  raw: unknown;
}

export interface SwapBuildResult {
  serializedTransactionBase64: string;
  raw: unknown;
}
