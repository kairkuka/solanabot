import { PublicKey, type Commitment, type Connection } from "@solana/web3.js";
import { TtlCache } from "./readers/cache.js";
import type {
  BuyerActivitySnapshot,
  EarlyBuyerReadInput,
  HolderDistributionSnapshot,
  LiquidityPoolSnapshot,
  LiquidityReadInput,
  NormalizedLaunchLiquiditySnapshot,
  ReaderResultMetadata,
  ReaderResultStatus,
  TokenMarketSnapshot
} from "./readers/types.js";
import { decodeSourceAwareLiquiditySnapshot } from "./readers/liquidity/registry.js";
import { normalizeLaunchLiquiditySnapshot } from "./readers/liquidity/normalizer.js";

const DEFAULT_CACHE_TTL_MS = 2_500;
const DEFAULT_NEGATIVE_RESULT_TTL_MS = 300;
const DEFAULT_MAX_CACHE_ENTRIES = 512;
const DEFAULT_COMMITMENT: Commitment = "processed";
const DEFAULT_EARLY_BUYER_SIGNATURE_LIMIT = 16;
const DEFAULT_EARLY_BUYER_TX_LIMIT = 12;

type LargestAccountsResult = Awaited<ReturnType<Connection["getTokenLargestAccounts"]>>;
type SignaturesResult = Awaited<ReturnType<Connection["getSignaturesForAddress"]>>;
type ParsedTransactionsResult = Awaited<ReturnType<Connection["getParsedTransactions"]>>;

export interface AccountReaderRpc {
  getTokenSupply(...args: Parameters<Connection["getTokenSupply"]>): ReturnType<Connection["getTokenSupply"]>;
  getTokenLargestAccounts(
    ...args: Parameters<Connection["getTokenLargestAccounts"]>
  ): ReturnType<Connection["getTokenLargestAccounts"]>;
  getTokenAccountBalance(
    ...args: Parameters<Connection["getTokenAccountBalance"]>
  ): ReturnType<Connection["getTokenAccountBalance"]>;
  getSignaturesForAddress(
    ...args: Parameters<Connection["getSignaturesForAddress"]>
  ): ReturnType<Connection["getSignaturesForAddress"]>;
  getParsedTransactions(
    ...args: Parameters<Connection["getParsedTransactions"]>
  ): ReturnType<Connection["getParsedTransactions"]>;
}

export interface AccountReadersOptions {
  cacheTtlMs?: number | undefined;
  negativeResultTtlMs?: number | undefined;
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

function uniqueWarnings(warnings: string[]): string[] {
  return [...new Set(warnings)];
}

function buildCacheKey(prefix: string, mint: string, suffix?: string): string {
  return suffix ? `${prefix}:${mint}:${suffix}` : `${prefix}:${mint}`;
}

function resolveSourceIdFromTags(tags: string[] | undefined): string | undefined {
  const sourceTag = tags?.find((tag) => tag.startsWith("source:"));
  if (!sourceTag) {
    return undefined;
  }
  const value = sourceTag.slice("source:".length).trim();
  return value.length > 0 ? value : undefined;
}

function buildLiquidityIdentity(input: LiquidityReadInput): string {
  const sourceId = input.sourceId ?? resolveSourceIdFromTags(input.tags) ?? "unknown_source";
  const sourceProgram = input.sourceProgram ?? "unknown_program";
  const contextId = input.contextId ?? "no_context";
  return `${sourceId}:${sourceProgram}:${contextId}`;
}

function buildMetadata(input: {
  source: ReaderResultMetadata["source"];
  status: ReaderResultStatus;
  observedAt?: number;
  warnings?: string[];
  cached?: boolean;
}): ReaderResultMetadata {
  return {
    source: input.source,
    status: input.status,
    cached: input.cached ?? false,
    complete: input.status === "complete",
    observedAt: input.observedAt ?? Date.now(),
    warnings: uniqueWarnings(input.warnings ?? [])
  };
}

function cloneMetadata(metadata: ReaderResultMetadata, cached: boolean): ReaderResultMetadata {
  return {
    source: metadata.source,
    status: metadata.status,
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

function cloneLiquiditySnapshot(
  snapshot: LiquidityPoolSnapshot,
  cached: boolean
): LiquidityPoolSnapshot {
  return {
    mint: snapshot.mint,
    sourceId: snapshot.sourceId,
    sourceProgram: snapshot.sourceProgram,
    recognizedPool: snapshot.recognizedPool,
    poolAddress: snapshot.poolAddress,
    liquiditySol: snapshot.liquiditySol,
    declaredLaunchLiquiditySol: snapshot.declaredLaunchLiquiditySol,
    observedReserveLiquiditySol: snapshot.observedReserveLiquiditySol,
    launchMechanismHint: snapshot.launchMechanismHint,
    poolMechanismHint: snapshot.poolMechanismHint,
    baseReserve: snapshot.baseReserve
      ? {
          account: snapshot.baseReserve.account,
          amountAtomic: snapshot.baseReserve.amountAtomic,
          amountSol: snapshot.baseReserve.amountSol,
          source: snapshot.baseReserve.source,
          unit: snapshot.baseReserve.unit
        }
      : undefined,
    quoteReserve: snapshot.quoteReserve
      ? {
          account: snapshot.quoteReserve.account,
          amountAtomic: snapshot.quoteReserve.amountAtomic,
          amountSol: snapshot.quoteReserve.amountSol,
          source: snapshot.quoteReserve.source,
          unit: snapshot.quoteReserve.unit
        }
      : undefined,
    metadata: cloneMetadata(snapshot.metadata, cached)
  };
}

function cloneNormalizedLaunchLiquiditySnapshot(
  snapshot: NormalizedLaunchLiquiditySnapshot,
  cached: boolean
): NormalizedLaunchLiquiditySnapshot {
  return {
    mint: snapshot.mint,
    sourceId: snapshot.sourceId,
    sourceProgram: snapshot.sourceProgram,
    launchMechanism: snapshot.launchMechanism,
    poolMechanism: snapshot.poolMechanism,
    declaredLaunchLiquiditySol: snapshot.declaredLaunchLiquiditySol,
    observedReserveLiquiditySol: snapshot.observedReserveLiquiditySol,
    normalizedLiquiditySol: snapshot.normalizedLiquiditySol,
    liquiditySignalKind: snapshot.liquiditySignalKind,
    signalAgreement: snapshot.signalAgreement,
    confidence: snapshot.confidence,
    metadata: cloneMetadata(snapshot.metadata, cached)
  };
}

function buildUnavailableBuyerSnapshot(input: {
  mint: string;
  boundedWindowScanned: number;
  parsedTransactions: number;
  warnings: string[];
}): BuyerActivitySnapshot {
  return {
    mint: input.mint,
    firstBuyerCount: undefined,
    boundedWindowScanned: input.boundedWindowScanned,
    parsedTransactions: input.parsedTransactions,
    metadata: buildMetadata({
      source: "unavailable",
      status: "unavailable",
      warnings: input.warnings
    })
  };
}

export class AccountReaders {
  private readonly cache: TtlCache<unknown>;
  private readonly negativeResultThrottle: TtlCache<string>;
  private readonly inFlight = new Map<string, Promise<unknown>>();
  private readonly cacheTtlMs: number;
  private readonly negativeResultTtlMs: number;
  private readonly commitment: Commitment;
  private readonly finality: "confirmed" | "finalized";
  private readonly earlyBuyerSignatureLimit: number;
  private readonly earlyBuyerTxLimit: number;

  constructor(
    private readonly connection: AccountReaderRpc,
    options: AccountReadersOptions = {}
  ) {
    this.cacheTtlMs = clampInteger(options.cacheTtlMs, DEFAULT_CACHE_TTL_MS, 50, 60_000);
    this.negativeResultTtlMs = clampInteger(
      options.negativeResultTtlMs,
      DEFAULT_NEGATIVE_RESULT_TTL_MS,
      25,
      5_000
    );
    const maxEntries = clampInteger(options.maxCacheEntries, DEFAULT_MAX_CACHE_ENTRIES, 32, 10_000);

    this.cache = new TtlCache<unknown>({
      defaultTtlMs: this.cacheTtlMs,
      maxEntries
    });
    this.negativeResultThrottle = new TtlCache<string>({
      defaultTtlMs: this.negativeResultTtlMs,
      maxEntries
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

    return this.coalescedRead(cacheKey, async () => {
      const secondCacheHit = this.cache.get(cacheKey);
      if (typeof secondCacheHit === "bigint") {
        return secondCacheHit;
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
    });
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

    return this.coalescedRead(cacheKey, async () => {
      const secondCacheHit = this.cache.get(cacheKey) as HolderDistributionSnapshot | undefined;
      if (secondCacheHit) {
        return cloneHolderSnapshot(secondCacheHit, true);
      }

      const [largestAccounts, supply] = await Promise.all([
        this.getLargestAccounts(mint),
        this.getTokenSupply(mint)
      ]);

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

      const status: ReaderResultStatus =
        supply !== undefined && top10HolderPct !== undefined ? "complete" : "partial";
      if (supply === undefined) {
        warnings.push("supply_unavailable");
      }

      const snapshot: HolderDistributionSnapshot = {
        mint,
        supply,
        holderCount: undefined,
        top10HolderPct,
        observedLargestAccounts,
        metadata: buildMetadata({
          source: "chain",
          status,
          warnings
        })
      };

      if (snapshot.supply !== undefined || snapshot.top10HolderPct !== undefined || observedLargestAccounts > 0) {
        this.cache.set(cacheKey, snapshot, this.cacheTtlMs);
      }

      return cloneHolderSnapshot(snapshot, false);
    });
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

    const throttleKey = buildCacheKey("early_buyers_negative", input.mint, `${maxSignatures}:${maxParsedTransactions}`);
    const throttledReason = this.negativeResultThrottle.get(throttleKey);
    if (throttledReason) {
      return buildUnavailableBuyerSnapshot({
        mint: input.mint,
        boundedWindowScanned: 0,
        parsedTransactions: 0,
        warnings: [`negative_result_throttled:${throttledReason}`]
      });
    }

    const mintKey = this.toMintKey(input.mint);
    if (!mintKey) {
      return undefined;
    }

    return this.coalescedRead(cacheKey, async () => {
      const secondCacheHit = this.cache.get(cacheKey) as BuyerActivitySnapshot | undefined;
      if (secondCacheHit) {
        return cloneBuyerSnapshot(secondCacheHit, true);
      }

      const secondThrottleReason = this.negativeResultThrottle.get(throttleKey);
      if (secondThrottleReason) {
        return buildUnavailableBuyerSnapshot({
          mint: input.mint,
          boundedWindowScanned: 0,
          parsedTransactions: 0,
          warnings: [`negative_result_throttled:${secondThrottleReason}`]
        });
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
        this.negativeResultThrottle.set(throttleKey, "no_signatures_in_window", this.negativeResultTtlMs);
        return buildUnavailableBuyerSnapshot({
          mint: input.mint,
          boundedWindowScanned: 0,
          parsedTransactions: 0,
          warnings: ["no_signatures_in_window"]
        });
      }

      const signatureIds = signatures
        .slice(0, maxParsedTransactions)
        .map((item) => item.signature)
        .filter((signature) => signature.length > 0);

      if (signatureIds.length === 0) {
        this.negativeResultThrottle.set(
          throttleKey,
          "signatures_missing_identifiers",
          this.negativeResultTtlMs
        );
        return buildUnavailableBuyerSnapshot({
          mint: input.mint,
          boundedWindowScanned: signatures.length,
          parsedTransactions: 0,
          warnings: ["signatures_missing_identifiers"]
        });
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
        this.negativeResultThrottle.set(
          throttleKey,
          "parsed_transactions_unavailable",
          this.negativeResultTtlMs
        );
        return buildUnavailableBuyerSnapshot({
          mint: input.mint,
          boundedWindowScanned: signatures.length,
          parsedTransactions: 0,
          warnings: uniqueWarnings([...warnings, "parsed_transactions_unavailable"])
        });
      }

      const snapshot: BuyerActivitySnapshot = {
        mint: input.mint,
        firstBuyerCount: buyers.size,
        boundedWindowScanned: signatures.length,
        parsedTransactions: parsedTxCount,
        metadata: buildMetadata({
          source: "chain",
          status: "bounded",
          warnings
        })
      };

      this.cache.set(cacheKey, snapshot, this.cacheTtlMs);
      return cloneBuyerSnapshot(snapshot, false);
    });
  }

  async getLiquidityPoolSnapshot(input: LiquidityReadInput): Promise<LiquidityPoolSnapshot | undefined> {
    const normalizedSourceId = input.sourceId ?? resolveSourceIdFromTags(input.tags);
    const normalizedInput: LiquidityReadInput = {
      ...input,
      sourceId: normalizedSourceId
    };

    const identity = buildLiquidityIdentity(normalizedInput);
    const cacheKey = buildCacheKey("liquidity_snapshot", input.mint, identity);
    const cached = this.cache.get(cacheKey) as LiquidityPoolSnapshot | undefined;
    if (cached) {
      return cloneLiquiditySnapshot(cached, true);
    }

    return this.coalescedRead(cacheKey, async () => {
      const secondCacheHit = this.cache.get(cacheKey) as LiquidityPoolSnapshot | undefined;
      if (secondCacheHit) {
        return cloneLiquiditySnapshot(secondCacheHit, true);
      }

      try {
        const decoded = await decodeSourceAwareLiquiditySnapshot(normalizedInput, {
          readTokenAccountBalance: async (account) => this.readTokenAccountBalance(account)
        });

        const snapshot: LiquidityPoolSnapshot =
          decoded ??
          {
            mint: input.mint,
            sourceId: normalizedSourceId,
            sourceProgram: input.sourceProgram,
            recognizedPool: false,
            metadata: buildMetadata({
              source: "unavailable",
              status: "unavailable",
              warnings: ["unsupported_or_missing_source_context"]
            })
          };

        if (snapshot.metadata.status !== "unavailable") {
          this.cache.set(cacheKey, snapshot, this.cacheTtlMs);
        }

        return cloneLiquiditySnapshot(snapshot, false);
      } catch (error) {
        return {
          mint: input.mint,
          sourceId: normalizedSourceId,
          sourceProgram: input.sourceProgram,
          recognizedPool: false,
          metadata: buildMetadata({
            source: "unavailable",
            status: "unavailable",
            warnings: [
              error instanceof Error ? `liquidity_decode_failed:${error.message}` : "liquidity_decode_failed"
            ]
          })
        };
      }
    });
  }

  async getNormalizedLaunchLiquiditySnapshot(
    input: LiquidityReadInput
  ): Promise<NormalizedLaunchLiquiditySnapshot | undefined> {
    const normalizedSourceId = input.sourceId ?? resolveSourceIdFromTags(input.tags);
    const normalizedInput: LiquidityReadInput = {
      ...input,
      sourceId: normalizedSourceId
    };

    const identity = buildLiquidityIdentity(normalizedInput);
    const cacheKey = buildCacheKey("normalized_liquidity_snapshot", input.mint, identity);
    const cached = this.cache.get(cacheKey) as NormalizedLaunchLiquiditySnapshot | undefined;
    if (cached) {
      return cloneNormalizedLaunchLiquiditySnapshot(cached, true);
    }

    return this.coalescedRead(cacheKey, async () => {
      const secondCacheHit = this.cache.get(cacheKey) as NormalizedLaunchLiquiditySnapshot | undefined;
      if (secondCacheHit) {
        return cloneNormalizedLaunchLiquiditySnapshot(secondCacheHit, true);
      }

      const rawSnapshot = await this.getLiquidityPoolSnapshot(normalizedInput);
      if (!rawSnapshot) {
        return {
          mint: input.mint,
          sourceId: normalizedSourceId,
          sourceProgram: input.sourceProgram,
          launchMechanism: "unknown",
          poolMechanism: "unknown",
          liquiditySignalKind: "unavailable",
          signalAgreement: "unavailable",
          confidence: "unavailable",
          metadata: buildMetadata({
            source: "unavailable",
            status: "unavailable",
            warnings: ["liquidity_snapshot_unavailable"]
          })
        };
      }

      const normalizedSnapshot = normalizeLaunchLiquiditySnapshot(rawSnapshot);
      if (normalizedSnapshot.metadata.status !== "unavailable") {
        this.cache.set(cacheKey, normalizedSnapshot, this.cacheTtlMs);
      }

      return cloneNormalizedLaunchLiquiditySnapshot(normalizedSnapshot, false);
    });
  }

  async getMarketSnapshot(mint: string): Promise<TokenMarketSnapshot> {
    const cacheKey = buildCacheKey("market_snapshot", mint);
    const cached = this.cache.get(cacheKey) as TokenMarketSnapshot | undefined;
    if (cached) {
      return cloneMarketSnapshot(cached, true);
    }

    return this.coalescedRead(cacheKey, async () => {
      const secondCacheHit = this.cache.get(cacheKey) as TokenMarketSnapshot | undefined;
      if (secondCacheHit) {
        return cloneMarketSnapshot(secondCacheHit, true);
      }

      const holderSnapshot = await this.getHolderDistributionSnapshot(mint);
      if (!holderSnapshot) {
        return {
          mint,
          metadata: buildMetadata({
            source: "unavailable",
            status: "unavailable",
            warnings: ["holder_distribution_unavailable"]
          })
        };
      }

      const snapshot: TokenMarketSnapshot = {
        mint,
        supply: holderSnapshot.supply,
        holderCount: holderSnapshot.holderCount,
        top10HolderPct: holderSnapshot.top10HolderPct,
        metadata: buildMetadata({
          source: holderSnapshot.metadata.source,
          status: holderSnapshot.metadata.status,
          observedAt: holderSnapshot.metadata.observedAt,
          warnings: holderSnapshot.metadata.warnings
        })
      };

      if (snapshot.supply !== undefined || snapshot.top10HolderPct !== undefined) {
        this.cache.set(cacheKey, snapshot, this.cacheTtlMs);
      }

      return cloneMarketSnapshot(snapshot, false);
    });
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

    return this.coalescedRead(cacheKey, async () => {
      const secondCacheHit = this.cache.get(cacheKey) as LargestAccountsResult | undefined;
      if (secondCacheHit) {
        return secondCacheHit;
      }

      try {
        const result = await this.connection.getTokenLargestAccounts(mintKey, this.commitment);
        this.cache.set(cacheKey, result, this.cacheTtlMs);
        return result;
      } catch {
        return undefined;
      }
    });
  }

  private async readTokenAccountBalance(
    account: string
  ): Promise<{ amountAtomic: bigint; decimals: number } | undefined> {
    const cacheKey = buildCacheKey("token_account_balance", account);
    const cached = this.cache.get(cacheKey) as { amountAtomic: bigint; decimals: number } | undefined;
    if (cached) {
      return {
        amountAtomic: cached.amountAtomic,
        decimals: cached.decimals
      };
    }

    let accountKey: PublicKey;
    try {
      accountKey = new PublicKey(account);
    } catch {
      return undefined;
    }

    return this.coalescedRead(cacheKey, async () => {
      const secondCacheHit = this.cache.get(cacheKey) as { amountAtomic: bigint; decimals: number } | undefined;
      if (secondCacheHit) {
        return {
          amountAtomic: secondCacheHit.amountAtomic,
          decimals: secondCacheHit.decimals
        };
      }

      try {
        const balance = await this.connection.getTokenAccountBalance(accountKey, this.commitment);
        const amountAtomic = toBigInt(balance.value.amount);
        if (amountAtomic === undefined) {
          return undefined;
        }

        const snapshot = {
          amountAtomic,
          decimals: balance.value.decimals
        };
        this.cache.set(cacheKey, snapshot, this.cacheTtlMs);
        return snapshot;
      } catch {
        return undefined;
      }
    });
  }

  private async coalescedRead<T>(key: string, readFn: () => Promise<T>): Promise<T> {
    const existing = this.inFlight.get(key) as Promise<T> | undefined;
    if (existing) {
      return existing;
    }

    const pending = (async () => readFn())();
    this.inFlight.set(key, pending as Promise<unknown>);

    try {
      return await pending;
    } finally {
      this.inFlight.delete(key);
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
  LiquidityPoolSnapshot,
  LiquidityReadInput,
  NormalizedLaunchLiquiditySnapshot,
  LiquidityReserveObservation,
  LaunchMechanismType,
  PoolMechanismType,
  LiquiditySignalKind,
  LiquiditySignalAgreement,
  LiquiditySignalConfidence,
  ReaderResultMetadata,
  ReaderResultStatus,
  TokenMarketSnapshot
} from "./readers/types.js";
