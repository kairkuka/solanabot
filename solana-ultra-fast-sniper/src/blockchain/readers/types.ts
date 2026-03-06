export type ReaderDataSource = "chain" | "source_logs" | "unavailable";
export type ReaderResultStatus = "complete" | "bounded" | "partial" | "unavailable";
export type LaunchMechanismType = "bonding_curve" | "amm_pool" | "unknown";
export type PoolMechanismType = "bonding_curve_pool" | "amm_pool" | "unknown";
export type LiquiditySignalKind = "declared" | "observed" | "combined" | "unavailable";
export type LiquiditySignalAgreement = "aligned" | "divergent" | "single_signal" | "unavailable";
export type LiquiditySignalConfidence = "high" | "medium" | "low" | "unavailable";

export interface ReaderResultMetadata {
  source: ReaderDataSource;
  status: ReaderResultStatus;
  cached: boolean;
  complete: boolean;
  observedAt: number;
  warnings: string[];
}

export interface HolderDistributionSnapshot {
  mint: string;
  supply?: bigint | undefined;
  holderCount?: number | undefined;
  top10HolderPct?: number | undefined;
  observedLargestAccounts: number;
  metadata: ReaderResultMetadata;
}

export interface BuyerActivitySnapshot {
  mint: string;
  firstBuyerCount?: number | undefined;
  boundedWindowScanned: number;
  parsedTransactions: number;
  metadata: ReaderResultMetadata;
}

export interface TokenMarketSnapshot {
  mint: string;
  supply?: bigint | undefined;
  holderCount?: number | undefined;
  top10HolderPct?: number | undefined;
  metadata: ReaderResultMetadata;
}

export interface EarlyBuyerReadInput {
  mint: string;
  maxSignatures?: number | undefined;
  maxParsedTransactions?: number | undefined;
}

export interface LiquidityReserveObservation {
  account?: string | undefined;
  amountAtomic?: bigint | undefined;
  amountSol?: number | undefined;
  source: ReaderDataSource;
  unit: "atomic" | "sol";
}

export interface LiquidityPoolSnapshot {
  mint: string;
  sourceId?: string | undefined;
  sourceProgram?: string | undefined;
  recognizedPool: boolean;
  poolAddress?: string | undefined;
  liquiditySol?: number | undefined;
  declaredLaunchLiquiditySol?: number | undefined;
  observedReserveLiquiditySol?: number | undefined;
  launchMechanismHint?: LaunchMechanismType | undefined;
  poolMechanismHint?: PoolMechanismType | undefined;
  baseReserve?: LiquidityReserveObservation | undefined;
  quoteReserve?: LiquidityReserveObservation | undefined;
  metadata: ReaderResultMetadata;
}

export interface NormalizedLaunchLiquiditySnapshot {
  mint: string;
  sourceId?: string | undefined;
  sourceProgram?: string | undefined;
  launchMechanism: LaunchMechanismType;
  poolMechanism: PoolMechanismType;
  declaredLaunchLiquiditySol?: number | undefined;
  observedReserveLiquiditySol?: number | undefined;
  normalizedLiquiditySol?: number | undefined;
  liquiditySignalKind: LiquiditySignalKind;
  signalAgreement: LiquiditySignalAgreement;
  confidence: LiquiditySignalConfidence;
  metadata: ReaderResultMetadata;
}

export interface LiquidityReadInput {
  mint: string;
  sourceId?: string | undefined;
  sourceProgram?: string | undefined;
  tags?: string[] | undefined;
  rawLogs?: string[] | undefined;
  contextId?: string | undefined;
}
