import { describe, expect, it, vi } from "vitest";
import { AccountReaders, type AccountReaderRpc } from "../src/blockchain/accountReaders.js";

const MINT = "So11111111111111111111111111111111111111112";

type TokenSupplyResult = Awaited<ReturnType<AccountReaderRpc["getTokenSupply"]>>;
type LargestAccountsResult = Awaited<ReturnType<AccountReaderRpc["getTokenLargestAccounts"]>>;
type TokenAccountBalanceResult = Awaited<ReturnType<AccountReaderRpc["getTokenAccountBalance"]>>;
type SignaturesResult = Awaited<ReturnType<AccountReaderRpc["getSignaturesForAddress"]>>;
type ParsedTransactionsResult = Awaited<ReturnType<AccountReaderRpc["getParsedTransactions"]>>;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function makeTokenSupply(amount: string): TokenSupplyResult {
  return {
    context: {
      apiVersion: "1.0.0",
      slot: 1
    },
    value: {
      amount,
      decimals: 6,
      uiAmount: Number(amount) / 1_000_000,
      uiAmountString: (Number(amount) / 1_000_000).toString()
    }
  } as unknown as TokenSupplyResult;
}

function makeLargestAccounts(amounts: string[]): LargestAccountsResult {
  return {
    context: {
      apiVersion: "1.0.0",
      slot: 1
    },
    value: amounts.map((amount, index) => ({
      address: `TokenAccount${index}`,
      amount,
      decimals: 6,
      uiAmount: Number(amount) / 1_000_000,
      uiAmountString: (Number(amount) / 1_000_000).toString()
    }))
  } as unknown as LargestAccountsResult;
}

function makeTokenAccountBalance(amount: string, decimals = 9): TokenAccountBalanceResult {
  return {
    context: {
      apiVersion: "1.0.0",
      slot: 1
    },
    value: {
      amount,
      decimals,
      uiAmount: Number(amount) / 10 ** decimals,
      uiAmountString: (Number(amount) / 10 ** decimals).toString()
    }
  } as unknown as TokenAccountBalanceResult;
}

function makeSignatures(signatures: string[]): SignaturesResult {
  return signatures.map((signature, index) => ({
    signature,
    slot: index + 1,
    err: null,
    memo: null,
    blockTime: null,
    confirmationStatus: "confirmed"
  })) as unknown as SignaturesResult;
}

function makeParsedTransactions(owners: string[]): ParsedTransactionsResult {
  return owners.map((owner, index) => ({
    meta: {
      preTokenBalances: [
        {
          accountIndex: index,
          mint: MINT,
          owner,
          uiTokenAmount: {
            amount: "0",
            decimals: 6,
            uiAmount: 0,
            uiAmountString: "0"
          }
        }
      ],
      postTokenBalances: [
        {
          accountIndex: index,
          mint: MINT,
          owner,
          uiTokenAmount: {
            amount: "100",
            decimals: 6,
            uiAmount: 0.0001,
            uiAmountString: "0.0001"
          }
        }
      ]
    }
  })) as unknown as ParsedTransactionsResult;
}

function buildRpcStub(overrides: Partial<AccountReaderRpc> = {}): AccountReaderRpc {
  return {
    getTokenSupply: overrides.getTokenSupply ?? (async () => makeTokenSupply("1000")),
    getTokenLargestAccounts:
      overrides.getTokenLargestAccounts ?? (async () => makeLargestAccounts(["100", "90", "80"])),
    getTokenAccountBalance:
      overrides.getTokenAccountBalance ?? (async () => makeTokenAccountBalance("1000000000", 9)),
    getSignaturesForAddress: overrides.getSignaturesForAddress ?? (async () => makeSignatures(["sig_1"])),
    getParsedTransactions: overrides.getParsedTransactions ?? (async () => makeParsedTransactions(["buyer_1"]))
  };
}

describe("AccountReaders", () => {
  it("coalesces concurrent identical holder reads to single underlying RPC work", async () => {
    const getTokenSupply = vi.fn(
      async () => {
        await sleep(20);
        return makeTokenSupply("1000");
      }
    ) as AccountReaderRpc["getTokenSupply"];
    const getTokenLargestAccounts = vi.fn(
      async () => {
        await sleep(20);
        return makeLargestAccounts(["300", "200", "100"]);
      }
    ) as AccountReaderRpc["getTokenLargestAccounts"];

    const readers = new AccountReaders(
      buildRpcStub({
        getTokenSupply,
        getTokenLargestAccounts
      }),
      {
        cacheTtlMs: 1_000
      }
    );

    const [first, second, third] = await Promise.all([
      readers.getHolderDistributionSnapshot(MINT),
      readers.getHolderDistributionSnapshot(MINT),
      readers.getHolderDistributionSnapshot(MINT)
    ]);

    expect(first?.top10HolderPct).toBe(60);
    expect(second?.top10HolderPct).toBe(60);
    expect(third?.top10HolderPct).toBe(60);
    expect(getTokenSupply).toHaveBeenCalledTimes(1);
    expect(getTokenLargestAccounts).toHaveBeenCalledTimes(1);
  });

  it("coalescing and TTL interact correctly: fresh read after TTL expiry", async () => {
    const getTokenSupply = vi.fn(
      async () => {
        await sleep(15);
        return makeTokenSupply("500");
      }
    ) as AccountReaderRpc["getTokenSupply"];

    const readers = new AccountReaders(
      buildRpcStub({
        getTokenSupply
      }),
      {
        cacheTtlMs: 60
      }
    );

    await Promise.all([readers.getTokenSupply(MINT), readers.getTokenSupply(MINT)]);
    expect(getTokenSupply).toHaveBeenCalledTimes(1);

    await sleep(90);
    await readers.getTokenSupply(MINT);
    expect(getTokenSupply).toHaveBeenCalledTimes(2);
  });

  it("marks chain-derived early buyer snapshot as bounded (not complete)", async () => {
    const readers = new AccountReaders(
      buildRpcStub({
        getSignaturesForAddress: async () => makeSignatures(["sig_1", "sig_2"]),
        getParsedTransactions: async () => makeParsedTransactions(["buyer_1", "buyer_2"])
      })
    );

    const snapshot = await readers.getEarlyBuyerSnapshot({ mint: MINT });
    expect(snapshot?.firstBuyerCount).toBe(2);
    expect(snapshot?.metadata.source).toBe("chain");
    expect(snapshot?.metadata.status).toBe("bounded");
    expect(snapshot?.metadata.complete).toBe(false);
  });

  it("market and holder snapshot metadata stay internally consistent", async () => {
    const readers = new AccountReaders(
      buildRpcStub({
        getTokenSupply: async () => makeTokenSupply("1000"),
        getTokenLargestAccounts: async () => makeLargestAccounts(["250", "150"])
      })
    );

    const holder = await readers.getHolderDistributionSnapshot(MINT);
    const market = await readers.getMarketSnapshot(MINT);

    expect(holder).toBeDefined();
    expect(market.top10HolderPct).toBe(holder?.top10HolderPct);
    expect(market.metadata.source).toBe(holder?.metadata.source);
    expect(market.metadata.status).toBe(holder?.metadata.status);
    expect(market.metadata.complete).toBe(holder?.metadata.complete);
  });

  it("failure paths still degrade gracefully", async () => {
    const readers = new AccountReaders(
      buildRpcStub({
        getTokenSupply: async () => {
          throw new Error("rpc down");
        },
        getTokenLargestAccounts: async () => {
          throw new Error("rpc down");
        },
        getSignaturesForAddress: async () => {
          throw new Error("rpc down");
        }
      })
    );

    await expect(readers.getHolderDistributionSnapshot(MINT)).resolves.toBeUndefined();
    await expect(readers.getTop10HolderConcentrationPct(MINT)).resolves.toBeUndefined();
    await expect(readers.getEarlyBuyerSnapshot({ mint: MINT })).resolves.toBeUndefined();
  });

  it("applies short-lived negative-result throttling for repeated unavailable early-buyer reads", async () => {
    const getSignaturesForAddress = vi.fn(
      async () => makeSignatures([])
    ) as AccountReaderRpc["getSignaturesForAddress"];

    const readers = new AccountReaders(
      buildRpcStub({
        getSignaturesForAddress
      }),
      {
        negativeResultTtlMs: 60
      }
    );

    const first = await readers.getEarlyBuyerSnapshot({ mint: MINT });
    const second = await readers.getEarlyBuyerSnapshot({ mint: MINT });

    expect(first?.metadata.status).toBe("unavailable");
    expect(first?.metadata.warnings).toContain("no_signatures_in_window");
    expect(second?.metadata.warnings.some((item) => item.includes("negative_result_throttled"))).toBe(true);
    expect(getSignaturesForAddress).toHaveBeenCalledTimes(1);

    await sleep(80);
    const third = await readers.getEarlyBuyerSnapshot({ mint: MINT });
    expect(third?.metadata.status).toBe("unavailable");
    expect(getSignaturesForAddress).toHaveBeenCalledTimes(2);
  });

  it("decodes source-aware liquidity snapshot for supported pump-style context", async () => {
    const readers = new AccountReaders(
      buildRpcStub({
        getTokenAccountBalance: async (account) => {
          const key = account.toBase58();
          if (key === "So11111111111111111111111111111111111111112") {
            return makeTokenAccountBalance("15000000000", 9);
          }
          return makeTokenAccountBalance("600000000", 6);
        }
      })
    );

    const snapshot = await readers.getLiquidityPoolSnapshot({
      mint: MINT,
      sourceId: "pump_style_v1",
      sourceProgram: "11111111111111111111111111111111",
      contextId: "sig_1",
      rawLogs: [
        "Program log: pool=11111111111111111111111111111111",
        "Program log: quote_vault=So11111111111111111111111111111111111111112",
        "Program log: base_vault=EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
        "Program log: initial_liquidity_sol=12.5"
      ]
    });

    expect(snapshot?.recognizedPool).toBe(true);
    expect(snapshot?.liquiditySol).toBe(12.5);
    expect(snapshot?.metadata.status).toBe("complete");
    expect(snapshot?.metadata.source).toBe("chain");
  });

  it("returns unavailable liquidity snapshot for unsupported source context", async () => {
    const readers = new AccountReaders(buildRpcStub());
    const snapshot = await readers.getLiquidityPoolSnapshot({
      mint: MINT,
      sourceId: "unsupported_source_v1",
      sourceProgram: "11111111111111111111111111111111",
      contextId: "sig_x",
      rawLogs: ["Program log: unknown launch"]
    });

    expect(snapshot?.metadata.status).toBe("unavailable");
    expect(snapshot?.metadata.warnings).toContain("unsupported_or_missing_source_context");
  });

  it("returns partial liquidity snapshot when only direct log liquidity is available", async () => {
    const readers = new AccountReaders(buildRpcStub());
    const snapshot = await readers.getLiquidityPoolSnapshot({
      mint: MINT,
      sourceId: "pump_style_v1",
      sourceProgram: "11111111111111111111111111111111",
      contextId: "sig_partial",
      rawLogs: ["Program log: initial_liquidity_sol=4.2", "Program log: pump launch event"]
    });

    expect(snapshot?.liquiditySol).toBe(4.2);
    expect(snapshot?.metadata.status).toBe("partial");
  });

  it("coalesces and caches liquidity snapshot reads", async () => {
    const getTokenAccountBalance = vi.fn(
      async () => {
        await sleep(20);
        return makeTokenAccountBalance("9000000000", 9);
      }
    ) as AccountReaderRpc["getTokenAccountBalance"];

    const readers = new AccountReaders(
      buildRpcStub({
        getTokenAccountBalance
      }),
      {
        cacheTtlMs: 60
      }
    );

    const input = {
      mint: MINT,
      sourceId: "pump_style_v1",
      sourceProgram: "11111111111111111111111111111111",
      contextId: "sig_cache",
      rawLogs: [
        "Program log: quote_vault=So11111111111111111111111111111111111111112",
        "Program log: pump launch event"
      ]
    };

    await Promise.all([
      readers.getLiquidityPoolSnapshot(input),
      readers.getLiquidityPoolSnapshot(input),
      readers.getLiquidityPoolSnapshot(input)
    ]);
    expect(getTokenAccountBalance).toHaveBeenCalledTimes(1);

    await sleep(90);
    await readers.getLiquidityPoolSnapshot(input);
    expect(getTokenAccountBalance).toHaveBeenCalledTimes(2);
  });

  it("normalizes declared-only liquidity as partial with non-max confidence", async () => {
    const readers = new AccountReaders(buildRpcStub());
    const snapshot = await readers.getNormalizedLaunchLiquiditySnapshot({
      mint: MINT,
      sourceId: "pump_style_v1",
      sourceProgram: "11111111111111111111111111111111",
      contextId: "sig_declared_only",
      rawLogs: ["Program log: initial_liquidity_sol=5.0", "Program log: pump launch event"]
    });

    expect(snapshot?.liquiditySignalKind).toBe("declared");
    expect(snapshot?.confidence).toBe("medium");
    expect(snapshot?.metadata.status).toBe("partial");
  });

  it("normalizes observed-only liquidity as partial with medium confidence", async () => {
    const readers = new AccountReaders(
      buildRpcStub({
        getTokenAccountBalance: async () => makeTokenAccountBalance("7000000000", 9)
      })
    );

    const snapshot = await readers.getNormalizedLaunchLiquiditySnapshot({
      mint: MINT,
      sourceId: "pump_style_v1",
      sourceProgram: "11111111111111111111111111111111",
      contextId: "sig_observed_only",
      rawLogs: [
        "Program log: quote_vault=So11111111111111111111111111111111111111112",
        "Program log: pump launch event"
      ]
    });

    expect(snapshot?.liquiditySignalKind).toBe("observed");
    expect(snapshot?.confidence).toBe("medium");
    expect(snapshot?.metadata.status).toBe("partial");
  });

  it("normalizes aligned declared+observed liquidity as combined/high confidence", async () => {
    const readers = new AccountReaders(
      buildRpcStub({
        getTokenAccountBalance: async () => makeTokenAccountBalance("10000000000", 9)
      })
    );

    const snapshot = await readers.getNormalizedLaunchLiquiditySnapshot({
      mint: MINT,
      sourceId: "pump_style_v1",
      sourceProgram: "11111111111111111111111111111111",
      contextId: "sig_aligned",
      rawLogs: [
        "Program log: initial_liquidity_sol=10.0",
        "Program log: quote_vault=So11111111111111111111111111111111111111112",
        "Program log: pump launch event"
      ]
    });

    expect(snapshot?.liquiditySignalKind).toBe("combined");
    expect(snapshot?.signalAgreement).toBe("aligned");
    expect(snapshot?.confidence).toBe("high");
  });

  it("normalizes divergent declared+observed liquidity with warning and reduced confidence", async () => {
    const readers = new AccountReaders(
      buildRpcStub({
        getTokenAccountBalance: async () => makeTokenAccountBalance("30000000000", 9)
      })
    );

    const snapshot = await readers.getNormalizedLaunchLiquiditySnapshot({
      mint: MINT,
      sourceId: "pump_style_v1",
      sourceProgram: "11111111111111111111111111111111",
      contextId: "sig_divergent",
      rawLogs: [
        "Program log: initial_liquidity_sol=10.0",
        "Program log: quote_vault=So11111111111111111111111111111111111111112",
        "Program log: pump launch event"
      ]
    });

    expect(snapshot?.liquiditySignalKind).toBe("combined");
    expect(snapshot?.signalAgreement).toBe("divergent");
    expect(snapshot?.confidence).toBe("low");
    expect(snapshot?.metadata.warnings.some((item) => item.includes("declared_observed_liquidity_divergence"))).toBe(true);
  });

  it("returns unavailable normalized semantics for unsupported source", async () => {
    const readers = new AccountReaders(buildRpcStub());
    const snapshot = await readers.getNormalizedLaunchLiquiditySnapshot({
      mint: MINT,
      sourceId: "unsupported_source_v1",
      sourceProgram: "11111111111111111111111111111111",
      contextId: "sig_unknown",
      rawLogs: ["Program log: unknown launch"]
    });

    expect(snapshot?.liquiditySignalKind).toBe("unavailable");
    expect(snapshot?.confidence).toBe("unavailable");
    expect(snapshot?.metadata.status).toBe("unavailable");
  });

  it("coalesces and caches normalized liquidity semantics reads", async () => {
    const getTokenAccountBalance = vi.fn(
      async () => {
        await sleep(20);
        return makeTokenAccountBalance("9000000000", 9);
      }
    ) as AccountReaderRpc["getTokenAccountBalance"];

    const readers = new AccountReaders(
      buildRpcStub({
        getTokenAccountBalance
      }),
      {
        cacheTtlMs: 60
      }
    );

    const input = {
      mint: MINT,
      sourceId: "pump_style_v1",
      sourceProgram: "11111111111111111111111111111111",
      contextId: "sig_norm_cache",
      rawLogs: [
        "Program log: initial_liquidity_sol=9.0",
        "Program log: quote_vault=So11111111111111111111111111111111111111112",
        "Program log: pump launch event"
      ]
    };

    await Promise.all([
      readers.getNormalizedLaunchLiquiditySnapshot(input),
      readers.getNormalizedLaunchLiquiditySnapshot(input),
      readers.getNormalizedLaunchLiquiditySnapshot(input)
    ]);
    expect(getTokenAccountBalance).toHaveBeenCalledTimes(1);

    await sleep(90);
    await readers.getNormalizedLaunchLiquiditySnapshot(input);
    expect(getTokenAccountBalance).toHaveBeenCalledTimes(2);
  });
});
