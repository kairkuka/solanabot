import { PublicKey, type Commitment, type Connection } from "@solana/web3.js";
import { TtlCache } from "./readers/cache.js";
import type {
  BuyerActivitySnapshot,
  EarlyBuyerReadInput,
  HolderDistributionSnapshot,
  ReaderResultMetadata,
  TokenMarketSnapshot
} from "./readers/types.js";

const DEFAULT_CACHE_TTL_MS = 2_500;
const DEFAULT_MAX_CACHE_ENTRIES = 512;
const DEFAULT_COMMITMENT: Commitment = "processed";
const DEFAULT_EARLY_BUYER_SIGNATURE_LIMIT = 16;
const DEFAULT_EARLY_BUYER_TX_LIMIT = 12;

type TokenSupplyResult = Awaited<ReturnType<Connection["getTokenSupply"]>>;
type LargestAccountsResult = Awaited<ReturnType<Connection["getTokenLargestAccounts"]>>;
type SignaturesResult = Awaited<ReturnType<Connection["getSignaturesForAddress"]>>;
type ParsedTransactionsResult = Awaited<ReturnType<Connection["getParsedTransactions"]>>;

export interface AccountReaderRpc {
  getTokenSupply(...args: Parameters<Connection["getTokenSupply"]>): ReturnType<Connection["getTokenSupply"]>;
  getTokenLargestAccounts(
    ...args: Parameters<Connection["getTokenLargestAccounts"]>
  ): ReturnType<Connection["getTokenLargestAccounts"]>;
  getSignaturesForAddress(
    ...args: Parameters<Connection["getSignaturesForAddress"]>
  ): ReturnType<Connection["getSignaturesForAddress"]>;
  getParsedTransactions(
    ...args: Parameters<Connection["getParsedTransactions"]>
  ): ReturnType<Connection["getParsedTransactions"]>;
}

export interface AccountReadersOptions {
  cacheTtlMs?: number | undefined;
  maxCacheEntries?: number | undefined;
  commitment?: Commitment | undefined;
  finality?: "confirmed" | "finalized" | undefined;
  earlyBuyerSignatureLimit?: number | undefined;
  earlyBuyerTxLimit?: number | undefined;
}

function toBigInt(value: string | undefined): bigint | undefined {
  if (!value) {
    return undefined;
  }

  try {
    return BigInt(value);
  } catch {
    return undefined;
  }
}

function clampPercentage(value: number): number {
  if (value < 0) {
    return 0;
  }
  if (value > 100) {
    return 100;
  }
  return value;
}

function clampInteger(value: number | undefined, fallback: number, min: number, max: number): number {
  const candidate = Number.isInteger(value) ? (value as number) : fallback;
  if (candidate < min) {
    return min;
  }
  if (candidate > max) {
    return max;
  }
  return candidate;
}

function cloneMetadata(metadata: ReaderResultMetadata, cached: boolean): ReaderResultMetadata {
  return {
    source: metadata.source,
    cached,
    complete: metadata.complete,
    observedAt: metadata.observedAt,
    warnings: [...metadata.warnings]
  };
}

function cloneHolderSnapshot(
  snapshot: HolderDistributionSnapshot,
  cached: boolean
): HolderDistributionSnapshot {
  return {
    mint: snapshot.mint,
    supply: snapshot.supply,
    holderCount: snapshot.holderCount,
    top10HolderPct: snapshot.top10HolderPct,
    observedLargestAccounts: snapshot.observedLargestAccounts,
    metadata: cloneMetadata(snapshot.metadata, cached)
  };
}

function cloneBuyerSnapshot(snapshot: BuyerActivitySnapshot, cached: boolean): BuyerActivitySnapshot {
  return {
    mint: snapshot.mint,
    firstBuyerCount: snapshot.firstBuyerCount,
    boundedWindowScanned: snapshot.boundedWindowScanned,
    parsedTransactions: snapshot.parsedTransactions,
    metadata: cloneMetadata(snapshot.metadata, cached)
  };
}

function cloneMarketSnapshot(snapshot: TokenMarketSnapshot, cached: boolean): TokenMarketSnapshot {
  return {
    mint: snapshot.mint,
    supply: snapshot.supply,
    holderCount: snapshot.holderCount,
    top10HolderPct: snapshot.top10HolderPct,
    metadata: cloneMetadata(snapshot.metadata, cached)
  };
}

function uniqueWarnings(warnings: string[]): string[] {
  return [...new Set(warnings)];
}

function buildCacheKey(prefix: string, mint: string, suffix?: string): string {
  return suffix ? `${prefix}:${mint}:${suffix}` : `${prefix}:${mint}`;
}

export class AccountReaders {
  private readonly cache: TtlCache<unknown>;
  private readonly cacheTtlMs: number;
  private readonly commitment: Commitment;
  private readonly finality: "confirmed" | "finalized";
  private readonly earlyBuyerSignatureLimit: number;
  private readonly earlyBuyerTxLimit: number;

  constructor(
    private readonly connection: AccountReaderRpc,
    options: AccountReadersOptions = {}
  ) {
    this.cacheTtlMs = clampInteger(options.cacheTtlMs, DEFAULT_CACHE_TTL_MS, 50, 60_000);
    this.cache = new TtlCache<unknown>({
      defaultTtlMs: this.cacheTtlMs,
      maxEntries: clampInteger(options.maxCacheEntries, DEFAULT_MAX_CACHE_ENTRIES, 32, 10_000)
    });
    this.commitment = options.commitment ?? DEFAULT_COMMITMENT;
    this.finality =
      options.finality ?? (this.commitment === "finalized" ? "finalized" : "confirmed");
    this.earlyBuyerSignatureLimit = clampInteger(
      options.earlyBuyerSignatureLimit,
      DEFAULT_EARLY_BUYER_SIGNATURE_LIMIT,
      1,
      64
    );
    this.earlyBuyerTxLimit = clampInteger(
      options.earlyBuyerTxLimit,
      DEFAULT_EARLY_BUYER_TX_LIMIT,
      1,
      this.earlyBuyerSignatureLimit
    );
  }

  async getTokenSupply(mint: string): Promise<bigint | undefined> {
    const cacheKey = buildCacheKey("token_supply", mint);
    const cached = this.cache.get(cacheKey);
    if (typeof cached === "bigint") {
      return cached;
    }

    const mintKey = this.toMintKey(mint);
    if (!mintKey) {
      return undefined;
    }

    try {
      const response = await this.connection.getTokenSupply(mintKey, this.commitment);
      const supply = toBigInt(response.value.amount);
      if (supply !== undefined) {
        this.cache.set(cacheKey, supply, this.cacheTtlMs);
      }
      return supply;
    } catch {
      return undefined;
    }
  }

  async getTop10HolderConcentrationPct(mint: string): Promise<number | undefined> {
    const snapshot = await this.getHolderDistributionSnapshot(mint);
    return snapshot?.top10HolderPct;
  }

  async getHolderDistributionSnapshot(mint: string): Promise<HolderDistributionSnapshot | undefined> {
    const cacheKey = buildCacheKey("holder_distribution", mint);
    const cached = this.cache.get(cacheKey) as HolderDistributionSnapshot | undefined;
    if (cached) {
      return cloneHolderSnapshot(cached, true);
    }

    const largestAccounts = await this.getLargestAccounts(mint);
    const supply = await this.getTokenSupply(mint);

    if (!largestAccounts && supply === undefined) {
      return undefined;
    }

    const warnings: string[] = [];
    const observedLargestAccounts = largestAccounts?.value.length ?? 0;

    let top10HolderPct: number | undefined;
    if (!largestAccounts) {
      warnings.push("largest_accounts_unavailable");
    } else if (supply === undefined) {
      warnings.push("supply_unavailable_for_top10");
    } else if (supply <= 0n) {
      warnings.push("supply_zero");
    } else {
      let top10Total = 0n;
      for (const account of largestAccounts.value.slice(0, 10)) {
        const amount = toBigInt(account.amount);
        if (amount === undefined) {
          warnings.push("invalid_largest_account_amount");
          continue;
        }
        top10Total += amount;
      }

      const ratioBps = Number((top10Total * 10_000n) / supply);
      if (Number.isFinite(ratioBps)) {
        top10HolderPct = clampPercentage(ratioBps / 100);
      } else {
        warnings.push("top10_ratio_overflow");
      }
    }

    if (supply === undefined) {
      warnings.push("supply_unavailable");
    }

    const snapshot: HolderDistributionSnapshot = {
      mint,
      supply,
      holderCount: undefined,
      top10HolderPct,
      observedLargestAccounts,
      metadata: {
        source: "chain",
        cached: false,
        complete: supply !== undefined && top10HolderPct !== undefined,
        observedAt: Date.now(),
        warnings: uniqueWarnings(warnings)
      }
    };

    if (snapshot.supply !== undefined || snapshot.top10HolderPct !== undefined || observedLargestAccounts > 0) {
      this.cache.set(cacheKey, snapshot, this.cacheTtlMs);
    }

    return snapshot;
  }

  async getEarlyBuyerSnapshot(input: EarlyBuyerReadInput): Promise<BuyerActivitySnapshot | undefined> {
    const maxSignatures = clampInteger(
      input.maxSignatures,
      this.earlyBuyerSignatureLimit,
      1,
      64
    );
    const maxParsedTransactions = clampInteger(
      input.maxParsedTransactions,
      this.earlyBuyerTxLimit,
      1,
      maxSignatures
    );

    const cacheKey = buildCacheKey(
      "early_buyers",
      input.mint,
      `${maxSignatures}:${maxParsedTransactions}`
    );
    const cached = this.cache.get(cacheKey) as BuyerActivitySnapshot | undefined;
    if (cached) {
      return cloneBuyerSnapshot(cached, true);
    }

    const mintKey = this.toMintKey(input.mint);
    if (!mintKey) {
      return undefined;
    }

    const signatures = await this.safeRead<SignaturesResult>(() =>
      this.connection.getSignaturesForAddress(
        mintKey,
        { limit: maxSignatures },
        this.finality
      )
    );
    if (!signatures) {
      return undefined;
    }

    if (signatures.length === 0) {
      return {
        mint: input.mint,
        firstBuyerCount: undefined,
        boundedWindowScanned: 0,
        parsedTransactions: 0,
        metadata: {
          source: "unavailable",
          cached: false,
          complete: false,
          observedAt: Date.now(),
          warnings: ["no_signatures_in_window"]
        }
      };
    }

    const signatureIds = signatures
      .slice(0, maxParsedTransactions)
      .map((item) => item.signature)
      .filter((signature) => signature.length > 0);

    if (signatureIds.length === 0) {
      return {
        mint: input.mint,
        firstBuyerCount: undefined,
        boundedWindowScanned: signatures.length,
        parsedTransactions: 0,
        metadata: {
          source: "unavailable",
          cached: false,
          complete: false,
          observedAt: Date.now(),
          warnings: ["signatures_missing_identifiers"]
        }
      };
    }

    const parsedTransactions = await this.safeRead<ParsedTransactionsResult>(() =>
      this.connection.getParsedTransactions(signatureIds, this.finality)
    );
    if (!parsedTransactions) {
      return undefined;
    }

    const buyers = new Set<string>();
    let parsedTxCount = 0;
    const warnings: string[] = [];

    for (const tx of parsedTransactions) {
      if (!tx?.meta) {
        warnings.push("transaction_meta_unavailable");
        continue;
      }

      parsedTxCount += 1;
      const preByAccountIndex = new Map<number, bigint>();

      for (const preBalance of tx.meta.preTokenBalances ?? []) {
        if (preBalance.mint !== input.mint || preBalance.accountIndex === undefined) {
          continue;
        }
        const amount = toBigInt(preBalance.uiTokenAmount.amount);
        if (amount !== undefined) {
          preByAccountIndex.set(preBalance.accountIndex, amount);
        }
      }

      for (const postBalance of tx.meta.postTokenBalances ?? []) {
        if (
          postBalance.mint !== input.mint ||
          postBalance.accountIndex === undefined ||
          !postBalance.owner
        ) {
          continue;
        }

        const postAmount = toBigInt(postBalance.uiTokenAmount.amount);
        if (postAmount === undefined) {
          continue;
        }

        const preAmount = preByAccountIndex.get(postBalance.accountIndex) ?? 0n;
        if (postAmount > preAmount) {
          buyers.add(postBalance.owner);
        }
      }
    }

    if (parsedTxCount === 0) {
      return {
        mint: input.mint,
        firstBuyerCount: undefined,
        boundedWindowScanned: signatures.length,
        parsedTransactions: 0,
        metadata: {
          source: "unavailable",
          cached: false,
          complete: false,
          observedAt: Date.now(),
          warnings: uniqueWarnings([...warnings, "parsed_transactions_unavailable"])
        }
      };
    }

    const snapshot: BuyerActivitySnapshot = {
      mint: input.mint,
      firstBuyerCount: buyers.size,
      boundedWindowScanned: signatures.length,
      parsedTransactions: parsedTxCount,
      metadata: {
        source: "chain",
        cached: false,
        complete: false,
        observedAt: Date.now(),
        warnings: uniqueWarnings(warnings)
      }
    };

    this.cache.set(cacheKey, snapshot, this.cacheTtlMs);
    return snapshot;
  }

  async getMarketSnapshot(mint: string): Promise<TokenMarketSnapshot> {
    const cacheKey = buildCacheKey("market_snapshot", mint);
    const cached = this.cache.get(cacheKey) as TokenMarketSnapshot | undefined;
    if (cached) {
      return cloneMarketSnapshot(cached, true);
    }

    const holderSnapshot = await this.getHolderDistributionSnapshot(mint);
    if (!holderSnapshot) {
      return {
        mint,
        metadata: {
          source: "unavailable",
          cached: false,
          complete: false,
          observedAt: Date.now(),
          warnings: ["holder_distribution_unavailable"]
        }
      };
    }

    const snapshot: TokenMarketSnapshot = {
      mint,
      supply: holderSnapshot.supply,
      holderCount: holderSnapshot.holderCount,
      top10HolderPct: holderSnapshot.top10HolderPct,
      metadata: {
        source: holderSnapshot.metadata.source,
        cached: false,
        complete: holderSnapshot.metadata.complete,
        observedAt: holderSnapshot.metadata.observedAt,
        warnings: [...holderSnapshot.metadata.warnings]
      }
    };

    if (snapshot.supply !== undefined || snapshot.top10HolderPct !== undefined) {
      this.cache.set(cacheKey, snapshot, this.cacheTtlMs);
    }
    return snapshot;
  }

  private async getLargestAccounts(mint: string): Promise<LargestAccountsResult | undefined> {
    const cacheKey = buildCacheKey("largest_accounts", mint);
    const cached = this.cache.get(cacheKey) as LargestAccountsResult | undefined;
    if (cached) {
      return cached;
    }

    const mintKey = this.toMintKey(mint);
    if (!mintKey) {
      return undefined;
    }

    try {
      const result = await this.connection.getTokenLargestAccounts(mintKey, this.commitment);
      this.cache.set(cacheKey, result, this.cacheTtlMs);
      return result;
    } catch {
      return undefined;
    }
  }

  private toMintKey(mint: string): PublicKey | undefined {
    try {
      return new PublicKey(mint);
    } catch {
      return undefined;
    }
  }

  private async safeRead<T>(readFn: () => Promise<T>): Promise<T | undefined> {
    try {
      return await readFn();
    } catch {
      return undefined;
    }
  }
}

export type {
  BuyerActivitySnapshot,
  EarlyBuyerReadInput,
  HolderDistributionSnapshot,
  ReaderResultMetadata,
  TokenMarketSnapshot
} from "./readers/types.js";
