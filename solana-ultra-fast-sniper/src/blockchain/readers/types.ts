export type ReaderDataSource = "chain" | "unavailable";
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
