import { describe, expect, it, vi } from "vitest";
import { AccountReaders, type AccountReaderRpc } from "../src/blockchain/accountReaders.js";

const MINT = "So11111111111111111111111111111111111111112";

type TokenSupplyResult = Awaited<ReturnType<AccountReaderRpc["getTokenSupply"]>>;
type LargestAccountsResult = Awaited<ReturnType<AccountReaderRpc["getTokenLargestAccounts"]>>;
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
});

