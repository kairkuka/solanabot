export type ReaderDataSource = "chain" | "source_logs" | "unavailable";
export type ReaderResultStatus = "complete" | "bounded" | "partial" | "unavailable";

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
  baseReserve?: LiquidityReserveObservation | undefined;
  quoteReserve?: LiquidityReserveObservation | undefined;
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
