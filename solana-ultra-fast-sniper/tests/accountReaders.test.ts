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
  const transactions = owners.map((owner, index) => ({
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
  }));

  return transactions as unknown as ParsedTransactionsResult;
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
  it("avoids duplicate holder RPC reads inside TTL window", async () => {
    const getTokenSupply = vi.fn(async () => makeTokenSupply("1000")) as AccountReaderRpc["getTokenSupply"];
    const getTokenLargestAccounts = vi.fn(
      async () => makeLargestAccounts(["200", "100", "50"])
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

    await readers.getTop10HolderConcentrationPct(MINT);
    await readers.getTop10HolderConcentrationPct(MINT);

    expect(getTokenSupply).toHaveBeenCalledTimes(1);
    expect(getTokenLargestAccounts).toHaveBeenCalledTimes(1);
  });

  it("refreshes cached reads after TTL expiry", async () => {
    const getTokenSupply = vi.fn(async () => makeTokenSupply("500")) as AccountReaderRpc["getTokenSupply"];
    const readers = new AccountReaders(
      buildRpcStub({
        getTokenSupply
      }),
      {
        cacheTtlMs: 50
      }
    );

    await readers.getTokenSupply(MINT);
    await sleep(70);
    await readers.getTokenSupply(MINT);

    expect(getTokenSupply).toHaveBeenCalledTimes(2);
  });

  it("computes and bounds top10 concentration correctly", async () => {
    const readers = new AccountReaders(
      buildRpcStub({
        getTokenSupply: async () => makeTokenSupply("1000"),
        getTokenLargestAccounts: async () => makeLargestAccounts(["900", "500", "250"])
      })
    );

    const snapshot = await readers.getHolderDistributionSnapshot(MINT);
    expect(snapshot?.top10HolderPct).toBe(100);
    expect(snapshot?.top10HolderPct).toBeLessThanOrEqual(100);
    expect(snapshot?.top10HolderPct).toBeGreaterThanOrEqual(0);
  });

  it("returns undefined gracefully on broken RPC reads", async () => {
    const readers = new AccountReaders(
      buildRpcStub({
        getTokenSupply: async () => {
          throw new Error("rpc down");
        },
        getTokenLargestAccounts: async () => {
          throw new Error("rpc down");
        }
      })
    );

    await expect(readers.getHolderDistributionSnapshot(MINT)).resolves.toBeUndefined();
    await expect(readers.getTop10HolderConcentrationPct(MINT)).resolves.toBeUndefined();
  });

  it("degrades early buyer snapshot safely when bounded window has no signatures", async () => {
    const readers = new AccountReaders(
      buildRpcStub({
        getSignaturesForAddress: async () => makeSignatures([])
      })
    );

    const snapshot = await readers.getEarlyBuyerSnapshot({ mint: MINT });
    expect(snapshot?.firstBuyerCount).toBeUndefined();
    expect(snapshot?.metadata.source).toBe("unavailable");
    expect(snapshot?.metadata.complete).toBe(false);
  });

  it("caches early buyer chain reads inside TTL window", async () => {
    const getSignaturesForAddress = vi.fn(
      async () => makeSignatures(["sig_1", "sig_2"])
    ) as AccountReaderRpc["getSignaturesForAddress"];
    const getParsedTransactions = vi.fn(
      async () => makeParsedTransactions(["buyer_1", "buyer_2"])
    ) as AccountReaderRpc["getParsedTransactions"];

    const readers = new AccountReaders(
      buildRpcStub({
        getSignaturesForAddress,
        getParsedTransactions
      }),
      {
        cacheTtlMs: 1_000
      }
    );

    const first = await readers.getEarlyBuyerSnapshot({ mint: MINT });
    const second = await readers.getEarlyBuyerSnapshot({ mint: MINT });

    expect(first?.firstBuyerCount).toBe(2);
    expect(second?.firstBuyerCount).toBe(2);
    expect(getSignaturesForAddress).toHaveBeenCalledTimes(1);
    expect(getParsedTransactions).toHaveBeenCalledTimes(1);
  });
});
